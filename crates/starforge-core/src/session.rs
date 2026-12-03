mod cognition;
mod conflict;
mod escalation;
pub mod exchange;
mod industry;
mod war;

use std::{
    cmp::Reverse,
    collections::{BTreeMap, BTreeSet, BinaryHeap},
};

use crate::{
    BuildCapacity, CommandEnvelope, CommandKind, EnergyPotential, EventKind, EventRecord,
    GameConfig, GameState, IndexedEventRecord, InfrastructureCondition, InfrastructureKind,
    InfrastructureProjectKind, InfrastructureProjectState, InfrastructureProjectView,
    LocationConnection, LocationKind, LocationState, LocationView, LocationVisibility,
    MAX_INFRASTRUCTURE_LEVEL, PlayerId, PlayerStateView, RelayStatus, ReplayLog, ResearchBranch,
    ResourceRichness, ResourceStockpiles, ScenarioConfig, SessionId, Snapshot, StrategicPosition,
    TerritoryState, TickId, TransitKind, TransitState, TransitView, ValidationError,
    command::format_reserved_throughput_shortfall, grouped_infrastructure_families,
    has_queued_infrastructure_family_project, infrastructure_family_kinds,
    infrastructure_family_level, research_preview, select_infrastructure_repair_target,
    strategic_strike_cost,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GameSession {
    pub(crate) seat_events: crate::frame::SeatEvents,
    session_id: SessionId,
    config: GameConfig,
    scenario: ScenarioConfig,
    state: GameState,
    event_log: Vec<EventRecord>,
    replay_log: ReplayLog,
    pending_commands: Vec<CommandEnvelope>,
}

impl GameSession {
    pub fn new(session_id: SessionId, config: GameConfig, scenario: ScenarioConfig) -> Self {
        let player_ids = scenario.player_ids.clone();
        let seed = scenario.seed;
        let starting_locations = scenario.starting_locations.clone();
        let connections = scenario.connections.clone();
        let event_log = vec![EventRecord {
            tick_id: Default::default(),
            player_id: None,
            kind: EventKind::SessionCreated {
                player_ids: player_ids.clone(),
                seed,
            },
        }];

        let mut session = Self {
            seat_events: Default::default(),
            session_id,
            state: GameState::new(
                player_ids,
                seed,
                starting_locations,
                connections,
                &config.balance,
            ),
            config,
            scenario,
            event_log,
            replay_log: ReplayLog::default(),
            pending_commands: Vec::new(),
        };
        session.refresh_visibility();
        session.refresh_contacts();
        session.refresh_frame_events();
        session
    }

    pub fn from_snapshot(mut snapshot: Snapshot) -> Self {
        snapshot.restore_elimination_results();
        let mut state = snapshot.state;
        for transit in state
            .transits
            .iter_mut()
            .filter(|t| t.depart_tick.0 == 0 && t.eta_tick.0 > 0)
        {
            if let Some(event)=snapshot.event_log.iter().rev().find(|e|e.player_id==Some(transit.player_id) && matches!(&e.kind,EventKind::TransitDispatched {transit_id,eta_tick,..} if *transit_id==transit.transit_id && *eta_tick==transit.eta_tick)) {
                transit.depart_tick=event.tick_id;
            }
        }
        state.normalize_infrastructure_families(&snapshot.config.balance);

        let mut session = Self {
            seat_events: snapshot.seat_events.unwrap_or_default(),
            session_id: snapshot.session_id,
            config: snapshot.config,
            scenario: snapshot.scenario,
            state,
            event_log: snapshot.event_log,
            replay_log: snapshot.replay_log,
            pending_commands: snapshot.pending_commands,
        };
        // An older save may already have an incident inside a siege.
        let besieged: Vec<_> = session
            .state
            .locations
            .iter()
            .filter(|l| l.military.siege.is_some() && l.friction.incident.is_some())
            .map(|l| l.location_id)
            .collect();
        for body in besieged {
            session.default_besieged_incident(body);
        }
        if session.config.balance.mind.is_some() {
            session.allocate_mind();
        }
        session.refresh_contacts();
        session.refresh_frame_events();
        session
    }

    pub fn from_snapshot_json(json: &str) -> Result<Self, crate::SnapshotError> {
        Snapshot::from_json(json).map(Self::from_snapshot)
    }

    pub fn replay_from_log(
        session_id: SessionId,
        config: GameConfig,
        scenario: ScenarioConfig,
        replay_log: ReplayLog,
    ) -> Result<Self, ValidationError> {
        let mut session = Self::new(session_id, config, scenario);
        let mut commands = replay_log.accepted_commands.clone();
        if session.config.balance.spatial {
            commands.sort_by_key(|command| command.issued_at_tick);
        } else {
            commands.sort_by_key(|command| {
                (
                    command.issued_at_tick,
                    command.apply_at_tick,
                    command.player_id,
                    command.command.clone(),
                )
            });
        }

        for command in commands {
            while session.state.tick_id < command.issued_at_tick && !session.skirmish_finished() {
                session.simulate_tick();
            }

            session.accept_command(command)?;
        }

        let target_tick = replay_log.max_apply_tick();
        while session.state.tick_id < target_tick && !session.skirmish_finished() {
            session.simulate_tick();
        }

        Ok(session)
    }

    pub const fn session_id(&self) -> SessionId {
        self.session_id
    }

    pub const fn config(&self) -> &GameConfig {
        &self.config
    }

    pub const fn scenario(&self) -> &ScenarioConfig {
        &self.scenario
    }

    pub const fn state(&self) -> &GameState {
        &self.state
    }

    pub fn event_log(&self) -> &[EventRecord] {
        &self.event_log
    }

    pub const fn replay_log(&self) -> &ReplayLog {
        &self.replay_log
    }

    pub fn pending_commands(&self) -> &[CommandEnvelope] {
        &self.pending_commands
    }

    pub fn next_random_u64(&mut self) -> u64 {
        self.state.next_random_u64()
    }

    pub fn set_lobby_name(&mut self, id: PlayerId, name: String) -> Result<(), ValidationError> {
        self.player_state(id)?;
        let lobby = self
            .config
            .balance
            .skirmish
            .as_mut()
            .filter(|s| s.hosted && self.state.tick_id.0 == 0)
            .ok_or_else(|| {
                ValidationError::new("not_lobby", "Names are set in the hosted lobby.")
            })?;
        lobby.player_names.insert(id, name);
        Ok(())
    }

    /// Finalize lobby assignments before the first hosted tick. Validate the entire list before applying it.
    pub fn fill_vacant_seats(&mut self, seats: &[PlayerId]) -> Result<(), ValidationError> {
        if self.current_tick().0 != 0
            || !self
                .config
                .balance
                .skirmish
                .as_ref()
                .is_some_and(|s| s.hosted)
        {
            return Err(ValidationError::new(
                "not_lobby",
                "Only a hosted lobby can fill vacant seats.",
            ));
        }
        for &id in seats {
            self.player_state(id)?;
        }
        let config = self.config.balance.skirmish.as_mut().unwrap();
        for &id in seats {
            if !config.bot_players.contains(&id) {
                config.bot_players.push(id);
                config
                    .personalities
                    .insert(id, crate::config::Personality::Standard);
            }
        }
        config.bot_players.sort_unstable();
        Ok(())
    }

    pub fn advance_tick(&mut self) {
        if self.skirmish_finished() {
            return;
        }
        self.simulate_tick();
        let Some(skirmish) = &self.config.balance.skirmish else {
            return;
        };
        if self.skirmish_finished() {
            return;
        }
        let mut reactions: Vec<_> = skirmish
            .bot_players
            .iter()
            .filter(|&&id| {
                self.player_state(id)
                    .is_ok_and(|p| p.collapse != crate::CommandCollapseState::Defeated)
            })
            .filter_map(|&player| {
                let tuning = skirmish.tuning(player);
                self.current_tick()
                    .0
                    .is_multiple_of(u64::from(tuning.reaction_ticks.get()))
                    .then_some((player, tuning))
            })
            .collect();
        // Both bots decide on the same tick. Seeded initiative shares first choice across seats.
        if self.state.players.len() > 2 && !reactions.is_empty() {
            let n = reactions.len();
            reactions.rotate_left((self.scenario.seed.0 % n as u64) as usize);
        } else if self.config.balance.mind.is_some() && self.scenario.seed.0 % 2 == 1 {
            reactions.reverse();
        }
        for (player, tuning) in reactions {
            if let Ok(frame) = self.frame(player, 0)
                && let Some(command) = self
                    .relief_order(player, &frame, tuning)
                    .or_else(|| crate::bot::decide_with(&frame, tuning))
            {
                // All orders, including rejections, enter the ordinary event log.
                let _ = self.issue_frame_command(player, command);
            }
        }
    }

    /// The one-seat variant of skirmish or full (the opening has its own rules).
    pub(crate) fn is_solo_match(&self) -> bool {
        self.state.players.len() == 1 && self.config.balance.skirmish.is_some()
    }

    pub(crate) fn private_intel(&self) -> bool {
        self.state.players.len() > 2
            || self
                .config
                .balance
                .skirmish
                .as_ref()
                .is_some_and(|s| s.hosted)
    }

    pub(crate) fn skirmish_finished(&self) -> bool {
        self.config.balance.skirmish.is_some() && self.state.victory != crate::VictoryState::Ongoing
    }

    // Replays already contain the bot orders issued on each decision tick.
    fn simulate_tick(&mut self) {
        self.state.tick_id = self.state.tick_id.next();
        self.event_log.push(EventRecord {
            tick_id: self.state.tick_id,
            player_id: None,
            kind: EventKind::TickAdvanced {
                tick_id: self.state.tick_id,
            },
        });

        self.apply_due_commands();

        let completions = self
            .state
            .advance_infrastructure_projects(&self.config.balance);
        if !completions.is_empty() {
            for completion in completions {
                let kind = match &completion.project_kind {
                    InfrastructureProjectKind::Recycle { refund, .. } => EventKind::InfraRecycled {
                        location_id: completion.location_id,
                        kind: completion.kind.clone(),
                        refund: refund.clone(),
                    },
                    InfrastructureProjectKind::Repair { .. } => {
                        EventKind::InfrastructureRepairCompleted {
                            location_id: completion.location_id,
                            kind: completion.kind.clone(),
                        }
                    }
                    InfrastructureProjectKind::Development { .. } => {
                        EventKind::InfrastructureDevelopmentCompleted {
                            location_id: completion.location_id,
                            kind: completion.kind.clone(),
                            achieved_level: infrastructure_family_level(
                                self.state
                                    .locations
                                    .iter()
                                    .find(|location| location.location_id == completion.location_id)
                                    .map(|location| location.infrastructure.as_slice())
                                    .unwrap_or(&[]),
                                completion.kind.clone(),
                            ),
                        }
                    }
                };
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: self
                        .location_state(completion.location_id)
                        .ok()
                        .and_then(|l| l.controller),
                    kind,
                });
            }

            for kind in self.economy_updated_events() {
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: None,
                    kind,
                });
            }
        }

        self.state.advance_resource_extraction(&self.config.balance);

        let condition_changes = self.state.advance_infrastructure_wear(&self.config.balance);
        if !condition_changes.is_empty() {
            for change in condition_changes {
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: self
                        .config
                        .balance
                        .skirmish
                        .as_ref()
                        .and_then(|_| self.location_state(change.location_id).ok()?.controller),
                    kind: EventKind::InfrastructureConditionChanged {
                        location_id: change.location_id,
                        kind: change.kind,
                        condition: change.condition,
                    },
                });
            }

            for kind in self.economy_updated_events() {
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: None,
                    kind,
                });
            }
        }

        self.update_training_priority();
        for event in self.advance_training_runs() {
            self.event_log.push(event);
        }

        for event in self.advance_research_projects() {
            self.event_log.push(event);
        }

        for event in self.advance_pacification() {
            self.event_log.push(event);
        }

        self.advance_friction();
        self.advance_war();
        for event in self.advance_takeover_resolution() {
            self.event_log.push(event);
        }

        self.refresh_visibility();

        self.restore_due_relays();
        let arrived_transits = self.state.resolve_arrived_transits();
        for transit in arrived_transits {
            if self.skirmish_finished() {
                break;
            }
            let first = self.event_log.len();
            let contacts = transit.contact_ids.clone();
            self.handle_arrived_transit(transit);
            if self.config.balance.skirmish.is_some() {
                self.seat_events
                    .arrivals
                    .push(crate::frame::ArrivalContacts {
                        events: first..self.event_log.len(),
                        contacts,
                    });
            }
        }

        if self.config.balance.skirmish.is_none() || self.config.balance.war().is_some() {
            for event in self.advance_command_collapse() {
                self.event_log.push(event);
            }
        }
        if self.config.balance.mind.is_some() {
            self.state.recompute_economy(&self.config.balance);
        }
        self.update_training_priority();
        self.sync_isolation();
        self.run_agents();
        self.refresh_contacts();
        self.refresh_frame_events();
    }

    pub fn accept_command(&mut self, command: CommandEnvelope) -> Result<(), ValidationError> {
        if command.session_id != self.session_id {
            return Err(ValidationError {
                code: "session_mismatch".to_owned(),
                message: "command session does not match the target session".to_owned(),
            });
        }

        if command.apply_at_tick < self.state.tick_id {
            let error = ValidationError {
                code: "apply_in_past".to_owned(),
                message: "command apply tick is in the past".to_owned(),
            };
            self.event_log.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: Some(command.player_id),
                kind: EventKind::CommandRejected {
                    command: command.command,
                    error: error.clone(),
                },
            });

            return Err(error);
        }

        if self.state.victory != crate::VictoryState::Ongoing {
            let error = ValidationError {
                code: "game_already_over".to_owned(),
                message: "the session already has a winner and cannot accept more commands"
                    .to_owned(),
            };
            self.event_log.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: Some(command.player_id),
                kind: EventKind::CommandRejected {
                    command: command.command,
                    error: error.clone(),
                },
            });

            return Err(error);
        }

        if matches!(
            self.player_state(command.player_id)?.collapse,
            crate::CommandCollapseState::Defeated
        ) {
            let error = ValidationError {
                code: "player_defeated".to_owned(),
                message: "defeated players can no longer issue commands".to_owned(),
            };
            self.event_log.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: Some(command.player_id),
                kind: EventKind::CommandRejected {
                    command: command.command,
                    error: error.clone(),
                },
            });

            return Err(error);
        }

        self.replay_log.accepted_commands.push(command.clone());
        self.event_log.push(EventRecord {
            tick_id: self.state.tick_id,
            player_id: Some(command.player_id),
            kind: EventKind::CommandAccepted {
                command: command.command.clone(),
                apply_at_tick: command.apply_at_tick,
            },
        });

        if command.apply_at_tick == self.state.tick_id {
            self.apply_command(command);
        } else {
            self.pending_commands.push(command);
            self.pending_commands.sort();
        }

        Ok(())
    }

    pub fn state_hash(&self) -> u64 {
        let bytes = serde_json::to_vec(&self.state)
            .expect("authoritative state should serialize for hashing");

        stable_hash(&bytes)
    }

    pub fn snapshot(&self) -> Snapshot {
        let mut snapshot = Snapshot::new(
            self.session_id,
            self.config.clone(),
            self.scenario.clone(),
            self.state.clone(),
            self.event_log.clone(),
            self.replay_log.clone(),
            self.pending_commands.clone(),
        );
        if self.config.balance.skirmish.is_some() {
            snapshot.seat_events = Some(self.seat_events.clone());
        }
        snapshot
    }

    pub fn snapshot_json(&self) -> Result<String, serde_json::Error> {
        self.snapshot().to_json()
    }

    pub fn current_tick(&self) -> TickId {
        self.state.tick_id
    }

    pub fn issue_command_now(
        &mut self,
        player_id: PlayerId,
        command: CommandKind,
    ) -> Result<(), ValidationError> {
        let before_events = self.event_log.len();
        let command_for_lookup = command.clone();
        self.accept_command(CommandEnvelope {
            session_id: self.session_id,
            player_id,
            issued_at_tick: self.state.tick_id,
            apply_at_tick: self.state.tick_id,
            command,
        })?;

        if let Some(error) =
            self.event_log[before_events..]
                .iter()
                .find_map(|event| match &event.kind {
                    EventKind::CommandRejected { command, error }
                        if event.player_id == Some(player_id) && *command == command_for_lookup =>
                    {
                        Some(error.clone())
                    }
                    _ => None,
                })
        {
            return Err(error);
        }

        Ok(())
    }

    pub fn advance_ticks(&mut self, ticks: u32) {
        for _ in 0..ticks {
            self.advance_tick();
            if self.state.victory != crate::VictoryState::Ongoing {
                break;
            }
        }
    }

    pub fn player_view(&self, player_id: PlayerId) -> Result<PlayerStateView, ValidationError> {
        let player = self.player_state(player_id)?;
        let locations: Vec<LocationView> = self
            .state
            .locations
            .iter()
            .map(|location| {
                let mut view = project_location_for_player(location, player_id, &player.visibility);
                if self.private_intel()
                    && self.config.balance.skirmish.is_some()
                    && location.controller != Some(player_id)
                {
                    let known = player.visibility.surveys.get(&location.location_id);
                    view.controller = known.and_then(|i| i.owner);
                    view.territory = match known {
                        Some(i) if i.destroyed => TerritoryState::Destroyed,
                        Some(i) if i.owner.is_some() => TerritoryState::Owned,
                        Some(_) => TerritoryState::Neutral,
                        None => TerritoryState::Obscured,
                    };
                    view.hostile_remnant_present = known.and_then(|i| i.remnant);
                    view.economy = None;
                    view.infrastructure_projects = None;
                    view.infrastructure = None;
                    view.contesting_players = None;
                    view.pacification_ticks_remaining = None;
                    view.relay_status = None;
                }
                view
            })
            .collect();
        let routes = project_routes_for_player(&self.state.connections, &locations);
        let transits = self
            .state
            .transits
            .iter()
            .filter(|transit| transit.player_id == player_id)
            .map(project_transit_for_player)
            .collect();

        Ok(PlayerStateView {
            tick_id: self.state.tick_id,
            player_id,
            model_tier: player.model_tier,
            economy: player.economy.clone(),
            throughput: player.throughput.clone(),
            research: player.research.clone(),
            training: player.training.clone(),
            collapse: player.collapse.clone(),
            visibility: player.visibility.clone(),
            locations,
            routes,
            transits,
        })
    }

    pub fn player_events(
        &self,
        player_id: PlayerId,
        from_tick: TickId,
    ) -> Result<Vec<EventRecord>, ValidationError> {
        self.player_state(player_id)?;

        Ok(self
            .event_log
            .iter()
            .enumerate()
            .filter(|(_, event)| event.tick_id >= from_tick)
            .filter(|(index, event)| self.event_visible_to_player(player_id, *index, event))
            .map(|(_, event)| event.clone())
            .collect())
    }

    pub fn player_events_from_index(
        &self,
        player_id: PlayerId,
        from_event_index: usize,
    ) -> Result<Vec<IndexedEventRecord>, ValidationError> {
        self.player_state(player_id)?;

        Ok(self
            .event_log
            .iter()
            .enumerate()
            .skip(from_event_index)
            .filter(|(index, event)| self.event_visible_to_player(player_id, *index, event))
            .map(|(event_index, record)| IndexedEventRecord {
                event_index,
                record: record.clone(),
            })
            .collect())
    }

    fn apply_due_commands(&mut self) {
        let pending_commands = std::mem::take(&mut self.pending_commands);
        let mut remaining_commands = Vec::with_capacity(pending_commands.len());

        for command in pending_commands {
            if command.apply_at_tick <= self.state.tick_id {
                self.apply_command(command);
            } else {
                remaining_commands.push(command);
            }
        }

        self.pending_commands = remaining_commands;
    }

    fn apply_command(&mut self, command: CommandEnvelope) {
        let player_id = command.player_id;
        let command_kind = command.command;

        let applied = match command_kind.clone() {
            CommandKind::Exchange { give, get, amount } => {
                self.exchange(player_id, give, get, amount)
            }
            CommandKind::BuildWarhead { body } => self.order_warhead(player_id, body, false),
            CommandKind::CancelWarhead { body } => self.order_warhead(player_id, body, true),
            CommandKind::SetMining { body, material } => self.set_mining(player_id, body, material),
            CommandKind::Recycle { body, infra } => self.recycle(player_id, body, infra),
            CommandKind::LaunchStrike {
                origin,
                target,
                warheads,
                r#yield,
            } => self.launch_salvo(
                player_id,
                origin,
                target,
                crate::escalation::Salvo { warheads, r#yield },
            ),
            CommandKind::RespondIncident { incident, response } => {
                self.respond(player_id, incident, &response, false)
            }
            CommandKind::DeployAgent { agent } => self.deploy_agent(player_id, agent),
            CommandKind::RetireAgent { agent } => self.retire_agent(player_id, agent),
            CommandKind::CancelResearch => self.cancel_project(player_id, false),
            CommandKind::CancelTraining => self.cancel_project(player_id, true),
            CommandKind::NoOp | CommandKind::AdvanceTick => Ok(Vec::new()),
            CommandKind::SetThroughputBudget {
                reserved_for_model_upkeep,
                reserved_for_training,
                reserved_for_research,
                reserved_for_agents,
            } => self.apply_set_throughput_budget(
                player_id,
                reserved_for_model_upkeep,
                reserved_for_training,
                reserved_for_research,
                reserved_for_agents,
            ),
            CommandKind::AssignAgent {
                role,
                scope,
                reserved_throughput,
            } => self.apply_assign_agent(player_id, role, scope, reserved_throughput),
            CommandKind::RegisterLocation { location_id, name } => {
                self.apply_register_location(location_id, name)
            }
            CommandKind::SetRelayStatus {
                location_id,
                relay_status,
            } => self.apply_set_relay_status(player_id, location_id, relay_status),
            CommandKind::QueueInfrastructureRepair {
                location_id,
                infrastructure_kind,
            } => {
                self.apply_queue_infrastructure_repair(player_id, location_id, infrastructure_kind)
            }
            CommandKind::QueueInfrastructureDevelopment {
                location_id,
                infrastructure_kind,
            } => self.apply_queue_infrastructure_development(
                player_id,
                location_id,
                infrastructure_kind,
            ),
            CommandKind::BuildUnit { body, unit, count } => {
                self.queue_units(player_id, body, unit, count)
            }
            CommandKind::CancelUnits { body, unit } => self.cancel_units(player_id, body, unit),
            CommandKind::SendFleet {
                origin,
                target,
                ships,
                troops,
            } => self.send_fleet(
                player_id,
                origin,
                target,
                crate::war::Forces { ships, troops },
            ),
            CommandKind::RelocateCapital { body } => self.relocate(player_id, body),
            CommandKind::DispatchSurveyTransit {
                origin_location_id,
                destination_location_id,
            } => self.apply_dispatch_transit(
                player_id,
                origin_location_id,
                destination_location_id,
                TransitKind::Survey,
            ),
            CommandKind::DispatchPacificationTransit {
                origin_location_id,
                destination_location_id,
            } => self.apply_dispatch_transit(
                player_id,
                origin_location_id,
                destination_location_id,
                TransitKind::Pacification,
            ),
            CommandKind::DispatchClaimTransit {
                origin_location_id,
                destination_location_id,
            } => self.apply_dispatch_transit(
                player_id,
                origin_location_id,
                destination_location_id,
                TransitKind::Claim,
            ),
            CommandKind::DispatchRaidTransit {
                origin_location_id,
                destination_location_id,
            } => self.apply_dispatch_transit(
                player_id,
                origin_location_id,
                destination_location_id,
                TransitKind::Raid,
            ),
            CommandKind::DispatchAssaultTransit {
                origin_location_id,
                destination_location_id,
            } => self.apply_dispatch_transit(
                player_id,
                origin_location_id,
                destination_location_id,
                TransitKind::Assault,
            ),
            CommandKind::DispatchStrategicStrike {
                origin_location_id,
                destination_location_id,
            } => self.apply_dispatch_transit(
                player_id,
                origin_location_id,
                destination_location_id,
                TransitKind::StrategicStrike,
            ),
            CommandKind::SurveyLocation { location_id } => {
                self.apply_survey_location(player_id, location_id)
            }
            CommandKind::StartTrainingRun { target_tier } => {
                self.apply_start_training_run(player_id, target_tier)
            }
            CommandKind::StartResearchProject {
                branch,
                target_level,
            } => self.apply_start_research_project(player_id, branch, target_level),
        };

        match applied {
            Ok(mut domain_events) => {
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: Some(player_id),
                    kind: EventKind::CommandApplied {
                        command: command_kind,
                    },
                });

                for kind in domain_events.drain(..) {
                    self.event_log.push(EventRecord {
                        tick_id: self.state.tick_id,
                        player_id: Some(player_id),
                        kind,
                    });
                }
            }
            Err(error) => {
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: Some(player_id),
                    kind: EventKind::CommandRejected {
                        command: command_kind,
                        error,
                    },
                });
            }
        }
        self.sync_isolation();
        self.update_training_priority();
        self.refresh_contacts();
        self.refresh_frame_events();
    }

    fn apply_set_throughput_budget(
        &mut self,
        player_id: PlayerId,
        reserved_for_model_upkeep: u32,
        reserved_for_training: u32,
        reserved_for_research: u32,
        reserved_for_agents: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if self.config.balance.automatic_priority {
            return Err(ValidationError::new(
                "automatic_priority",
                "Model upkeep and training are reserved automatically",
            ));
        }
        let player = self.player_state_mut(player_id)?;
        let total_reserved = reserved_for_model_upkeep
            + reserved_for_training
            + reserved_for_research
            + reserved_for_agents;

        if total_reserved > player.economy.usable_throughput {
            return Err(ValidationError {
                code: "throughput_overallocated".to_owned(),
                message: "reserved throughput cannot exceed computed usable throughput".to_owned(),
            });
        }

        player.throughput.reserved_for_model_upkeep = reserved_for_model_upkeep;
        player.throughput.reserved_for_training = reserved_for_training;
        player.throughput.reserved_for_research = reserved_for_research;
        player.throughput.reserved_for_agents = reserved_for_agents;

        Ok(vec![EventKind::ThroughputBudgetSet {
            reserved_for_model_upkeep,
            reserved_for_training,
            reserved_for_research,
            reserved_for_agents,
            available: player.throughput.available,
        }])
    }

    fn apply_assign_agent(
        &mut self,
        player_id: PlayerId,
        role: String,
        scope: String,
        reserved_throughput: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if self.config.balance.mind.is_some() {
            return Err(ValidationError::new(
                "choose_agent",
                "Deploy an agent role from the catalog.",
            ));
        }
        let player = self.player_state_mut(player_id)?;
        let remaining_capacity = player
            .throughput
            .available
            .saturating_sub(player.throughput.reserved_for_model_upkeep)
            .saturating_sub(player.throughput.reserved_for_training)
            .saturating_sub(player.throughput.reserved_for_research)
            .saturating_sub(player.throughput.reserved_for_agents);

        if reserved_throughput > remaining_capacity {
            return Err(ValidationError {
                code: "insufficient_throughput".to_owned(),
                message: "agent assignment exceeds remaining throughput capacity".to_owned(),
            });
        }

        player.agents.push(crate::AgentAssignment {
            suspended: false,
            role: role.clone(),
            scope: scope.clone(),
            reserved_throughput,
        });
        player.throughput.reserved_for_agents += reserved_throughput;

        Ok(vec![EventKind::AgentAssigned {
            role,
            scope,
            reserved_throughput,
        }])
    }

    fn apply_register_location(
        &mut self,
        location_id: u32,
        name: String,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if self
            .state
            .locations
            .iter()
            .any(|location| location.location_id == location_id)
        {
            return Err(ValidationError {
                code: "duplicate_location".to_owned(),
                message: "location id already exists in the session".to_owned(),
            });
        }

        self.state.locations.push(LocationState {
            mining_focus: None,
            installed_cost: Default::default(),
            crippled_families: Vec::new(),
            last_impact: None,
            friction: Default::default(),
            military: Default::default(),
            relay_restore_at: None,
            site: None,
            orbit: None,
            location_id,
            name: name.clone(),
            kind: LocationKind::BarrenWorld,
            resource_richness: ResourceRichness::Sparse,
            energy_potential: EnergyPotential::Low,
            build_capacity: BuildCapacity::Constrained,
            strategic_position: StrategicPosition::Peripheral,
            territory: TerritoryState::Neutral,
            controller: None,
            homeworld_of: None,
            relay_status: RelayStatus::default(),
            orbital_slots: 1,
            has_environmental_hazard: false,
            infrastructure: Vec::new(),
            infrastructure_projects: Vec::new(),
            economy: Default::default(),
            stockpiles: Default::default(),
            hostile_remnant: None,
            contesting_players: Vec::new(),
            takeover_attacker: None,
            takeover_ticks_remaining: 0,
            pacification_ticks_remaining: 0,
        });
        self.state
            .locations
            .sort_by_key(|location| location.location_id);
        self.state.recompute_economy(&self.config.balance);

        Ok(vec![EventKind::LocationRegistered { location_id, name }])
    }

    fn apply_set_relay_status(
        &mut self,
        player_id: PlayerId,
        location_id: u32,
        relay_status: RelayStatus,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let location = self.controlled_location_state_mut(player_id, location_id)?;
        if location.relay_restore_at.is_some() {
            return Err(ValidationError::new(
                "relay_cut",
                "Repair the cut relay to reconnect this world",
            ));
        }
        location.relay_status = relay_status.clone();
        self.state.recompute_economy(&self.config.balance);

        let mut events = vec![EventKind::RelayStatusChanged {
            location_id,
            relay_status,
        }];
        events.extend(self.economy_updated_events());

        Ok(events)
    }

    fn apply_queue_infrastructure_repair(
        &mut self,
        player_id: PlayerId,
        location_id: u32,
        infrastructure_kind: InfrastructureKind,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if self
            .controlled_location_state(player_id, location_id)?
            .recycling(&infrastructure_kind)
        {
            return Err(ValidationError::new(
                "recycle_underway",
                "Work is already underway on this family",
            ));
        }
        if infrastructure_kind == InfrastructureKind::RelayUplink
            && self
                .controlled_location_state(player_id, location_id)?
                .relay_restore_at
                .is_some()
            && let Some(rules) = self.config.balance.conflict()
        {
            let cost = rules.restore_cost.clone();
            self.pay_project_cost(
                player_id,
                location_id,
                self.config.balance.friction.is_none(),
                &cost,
                "relay repair",
            )?;
            self.restore_relay(location_id);
            return Ok(vec![EventKind::RelayRestored { location_id }]);
        }
        let (
            connected_to_empire,
            build_capacity,
            has_environmental_hazard,
            condition,
            target_index,
        ) = {
            let location = self.controlled_location_state(player_id, location_id)?;
            if has_queued_infrastructure_family_project(
                &location.infrastructure_projects,
                infrastructure_kind.clone(),
            ) {
                return Err(ValidationError {
                    code: "infrastructure_project_already_queued".to_owned(),
                    message:
                        "a repair or development project is already queued for this infrastructure family"
                            .to_owned(),
                });
            }

            let queued_target_indices: Vec<usize> = location
                .infrastructure_projects
                .iter()
                .filter_map(|project| match project.kind {
                    InfrastructureProjectKind::Repair {
                        infrastructure_kind: ref queued_kind,
                        target_index,
                    } if *queued_kind == infrastructure_kind => Some(target_index),
                    _ => None,
                })
                .collect();

            let (target_index, condition) = select_infrastructure_repair_target(
                &location.infrastructure,
                infrastructure_kind.clone(),
                &queued_target_indices,
            )
                .ok_or(ValidationError {
                    code: if location
                        .infrastructure
                        .iter()
                        .any(|infrastructure| infrastructure.kind == infrastructure_kind)
                    {
                        "infrastructure_not_damaged".to_owned()
                    } else {
                        "missing_infrastructure".to_owned()
                    },
                    message: if location
                        .infrastructure
                        .iter()
                        .any(|infrastructure| infrastructure.kind == infrastructure_kind)
                    {
                        "repair can only be queued for degraded or offline infrastructure that is not already under repair"
                            .to_owned()
                    } else {
                        "repair command references infrastructure that is not present at the location"
                            .to_owned()
                    },
                })?;

            (
                location.economy.connected_to_empire,
                location.build_capacity.clone(),
                location.has_environmental_hazard,
                condition,
                target_index,
            )
        };
        let industry_level = self.player_state(player_id)?.research.industry_level;

        let preview = self.config.balance.repair(
            &infrastructure_kind,
            &condition,
            build_capacity,
            has_environmental_hazard,
            industry_level,
        );
        let cost = preview.cost.clone();
        let duration_ticks = preview.duration_ticks;

        self.pay_project_cost(player_id, location_id, connected_to_empire, &cost, "repair")?;

        let location = self.controlled_location_state_mut(player_id, location_id)?;
        location
            .infrastructure_projects
            .push(InfrastructureProjectState {
                started_at: None,
                kind: InfrastructureProjectKind::Repair {
                    infrastructure_kind: infrastructure_kind.clone(),
                    target_index,
                },
                remaining_ticks: duration_ticks,
                total_ticks: duration_ticks,
            });
        self.state.recompute_economy(&self.config.balance);

        Ok(vec![EventKind::InfrastructureRepairQueued {
            location_id,
            kind: infrastructure_kind,
            duration_ticks,
            cost,
        }])
    }

    fn apply_queue_infrastructure_development(
        &mut self,
        player_id: PlayerId,
        location_id: u32,
        infrastructure_kind: InfrastructureKind,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if self
            .config
            .balance
            .buildable
            .as_ref()
            .is_some_and(|kinds| !kinds.contains(&infrastructure_kind))
        {
            return Err(ValidationError::new(
                "unavailable_family",
                "This ruleset does not offer that upgrade",
            ));
        }
        if self.config.balance.war().is_none()
            && matches!(
                infrastructure_kind,
                InfrastructureKind::DefenseLattice
                    | InfrastructureKind::SensorArray
                    | InfrastructureKind::ComputePlatform
                    | InfrastructureKind::HarvestPlatform
            )
        {
            return Err(ValidationError::new(
                "unavailable_family",
                "This scenario does not offer that installation.",
            ));
        }
        let (connected_to_empire, build_capacity, has_environmental_hazard, target_level) = {
            let location = self.controlled_location_state(player_id, location_id)?;
            if has_queued_infrastructure_family_project(
                &location.infrastructure_projects,
                infrastructure_kind.clone(),
            ) {
                return Err(ValidationError {
                    code: "infrastructure_project_already_queued".to_owned(),
                    message:
                        "a repair or development project is already queued for this infrastructure family"
                            .to_owned(),
                });
            }
            if let Some(e) = self.war_gate(
                self.player_state(player_id)?.model_tier,
                location,
                &infrastructure_kind,
            ) {
                return Err(e);
            }
            if let Some(e) = self.complex_gate(
                self.player_state(player_id)?.model_tier,
                location,
                &infrastructure_kind,
            ) {
                return Err(e);
            }
            let current_level =
                infrastructure_family_level(&location.infrastructure, infrastructure_kind.clone());
            if infrastructure_kind == InfrastructureKind::CommandNexus && current_level == 0 {
                return Err(ValidationError {
                    code: "manual_nexus_not_allowed".to_owned(),
                    message:
                        "command nexus progression must start from seeded colony or homeworld infrastructure"
                            .to_owned(),
                });
            }
            let max_level = self
                .config
                .balance
                .level_cap(&location.kind, &infrastructure_kind);
            if max_level == 0 {
                return Err(ValidationError::new(
                    "unavailable_family",
                    format!(
                        "A {} cannot host a {}",
                        <&str>::from(&location.kind).replace('_', " "),
                        <&str>::from(&infrastructure_kind).replace('_', " ")
                    ),
                ));
            }
            if current_level >= max_level {
                return Err(ValidationError {
                    code: "max_infrastructure_level".to_owned(),
                    message: format!(
                        "{infrastructure_kind:?} is already at the maximum level of {max_level}"
                    ),
                });
            }

            (
                location.economy.connected_to_empire,
                location.build_capacity.clone(),
                location.has_environmental_hazard,
                current_level.saturating_add(1),
            )
        };
        let industry_level = self.player_state(player_id)?.research.industry_level;

        if let Some(error) = self.datacenter_gate(
            self.player_state(player_id)?.model_tier,
            &infrastructure_kind,
            target_level,
        ) {
            return Err(error);
        }
        let preview = self.config.balance.construction(
            &infrastructure_kind,
            build_capacity,
            has_environmental_hazard,
            industry_level,
            target_level,
        );
        let cost = preview.cost.clone();
        let duration_ticks = preview.duration_ticks;

        self.pay_project_cost(
            player_id,
            location_id,
            connected_to_empire,
            &cost,
            "development",
        )?;

        let started_at = self
            .config
            .balance
            .mind
            .as_ref()
            .map(|_| self.current_tick());
        let location = self.controlled_location_state_mut(player_id, location_id)?;
        location
            .infrastructure_projects
            .push(InfrastructureProjectState {
                started_at,
                kind: InfrastructureProjectKind::Development {
                    paid: cost.clone(),
                    infrastructure_kind: infrastructure_kind.clone(),
                },
                remaining_ticks: duration_ticks,
                total_ticks: duration_ticks,
            });
        self.state.recompute_economy(&self.config.balance);

        Ok(vec![EventKind::InfrastructureDevelopmentQueued {
            location_id,
            kind: infrastructure_kind,
            target_level,
            duration_ticks,
            cost,
        }])
    }

    fn apply_dispatch_transit(
        &mut self,
        player_id: PlayerId,
        origin_location_id: u32,
        destination_location_id: u32,
        kind: TransitKind,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if kind == TransitKind::Assault && self.config.balance.war().is_some() {
            let origin = self.controlled_location_state(player_id, origin_location_id)?;
            return self.send_fleet(
                player_id,
                origin_location_id,
                destination_location_id,
                origin.military.forces,
            );
        }
        if origin_location_id == destination_location_id {
            return Err(ValidationError {
                code: "same_origin_destination".to_owned(),
                message: "transit requires distinct origin and destination locations".to_owned(),
            });
        }

        self.controlled_location_state(player_id, origin_location_id)?;
        self.location_exists(destination_location_id)?;
        self.validate_transit_origin(player_id, origin_location_id, &kind)?;
        self.validate_transit_destination(player_id, destination_location_id, &kind)?;
        if kind == TransitKind::StrategicStrike {
            self.pay_strategic_strike_cost(player_id, origin_location_id)?;
            self.state.recompute_economy(&self.config.balance);
        }
        let travel_time_ticks =
            self.travel_time_for_transit(origin_location_id, destination_location_id, &kind)?;
        let cost = self
            .config
            .balance
            .expedition_cost_at(&kind, &self.location_state(destination_location_id)?.kind);
        if !cost.is_zero() {
            if let Some(error) = self
                .player_state(player_id)?
                .economy
                .connected_stockpiles
                .shortfall(&cost)
            {
                return Err(error);
            }
            self.spend_connected_stockpiles(player_id, origin_location_id, &cost)?;
            self.state.recompute_economy(&self.config.balance);
        }
        let transit_id = self.state.next_transit_id();
        let eta_tick = TickId::new(
            self.state
                .tick_id
                .0
                .saturating_add(u64::from(travel_time_ticks)),
        );

        let force = self.config.balance.conflict().and_then(|_| match kind {
            TransitKind::Raid => Some(self.raid_strength(destination_location_id)),
            TransitKind::Assault => Some(self.expedition_strength(player_id)),
            _ => None,
        });
        self.state.transits.push(TransitState {
            salvo: None,
            warned: vec![],
            forces: None,
            force,
            contact_ids: Default::default(),
            transit_id,
            depart_tick: self.state.tick_id,
            player_id,
            origin_id: origin_location_id,
            destination_id: destination_location_id,
            eta_tick,
            kind: kind.clone(),
        });
        self.state
            .transits
            .sort_by_key(|transit| (transit.eta_tick, transit.transit_id));

        Ok(vec![EventKind::TransitDispatched {
            transit_id,
            origin_id: origin_location_id,
            destination_id: destination_location_id,
            eta_tick,
            kind,
        }])
    }

    fn validate_transit_origin(
        &self,
        player_id: PlayerId,
        origin_location_id: u32,
        kind: &TransitKind,
    ) -> Result<(), ValidationError> {
        let origin = self.controlled_location_state(player_id, origin_location_id)?;

        if (origin.orbit.is_some() || !self.config.balance.expedition_cost(kind).is_zero())
            && !origin.economy.connected_to_empire
        {
            return Err(ValidationError::new(
                "disconnected_origin",
                "Launch requires a relay-connected world",
            ));
        }
        match kind {
            TransitKind::Assault if self.config.balance.conflict().is_some() => {}
            TransitKind::Raid if self.config.balance.conflict().is_none() => {
                return Err(ValidationError::new(
                    "conflict_unavailable",
                    "Relay raids are unavailable in this scenario",
                ));
            }
            TransitKind::StrategicStrike if self.config.balance.conflict().is_some() => {
                return Err(ValidationError::new(
                    "strike_unavailable",
                    "Strategic strikes are unavailable in a skirmish",
                ));
            }
            TransitKind::Raid => {}
            TransitKind::Assault => {
                if self.assault_strength(player_id, origin) == 0 {
                    return Err(ValidationError {
                        code: "missing_assault_staging".to_owned(),
                        message: "assaults require an operational military works or shipyard at the origin"
                            .to_owned(),
                    });
                }
            }
            TransitKind::StrategicStrike => {
                if self.strategic_strike_strength(player_id, origin) == 0 {
                    return Err(ValidationError {
                        code: "missing_strike_staging".to_owned(),
                        message: "strategic strikes require an operational military works or shipyard at the origin"
                            .to_owned(),
                    });
                }
            }
            TransitKind::Fleet
            | TransitKind::Survey
            | TransitKind::Pacification
            | TransitKind::Claim => {}
        }

        Ok(())
    }

    fn apply_survey_location(
        &mut self,
        player_id: PlayerId,
        location_id: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        self.location_exists(location_id)?;

        let can_survey = self.state.locations.iter().any(|location| {
            location.location_id == location_id
                && location.controller == Some(player_id)
                && location.territory == TerritoryState::Owned
        }) || self
            .player_state(player_id)?
            .visibility
            .observed_location_ids
            .contains(&location_id);
        if !can_survey {
            return Err(ValidationError {
                code: "location_not_observed".to_owned(),
                message: "survey requires current visibility at the target location".to_owned(),
            });
        }

        self.record_survey(player_id, location_id);
        let player = self.player_state_mut(player_id)?;
        player.visibility.mark_surveyed(location_id);

        Ok(vec![EventKind::LocationSurveyed { location_id }])
    }

    pub(crate) fn datacenter_gate(
        &self,
        tier: u8,
        kind: &InfrastructureKind,
        target_level: u8,
    ) -> Option<ValidationError> {
        if tier == 1
            && *kind == InfrastructureKind::Datacenter
            && self
                .config
                .balance
                .skirmish
                .as_ref()
                .and_then(|s| s.foundation_datacenter_cap)
                .is_some_and(|cap| target_level > cap)
        {
            return Some(ValidationError::new(
                "needs_analytical",
                format!("Reach Analytical to build a level {target_level} datacenter"),
            ));
        }
        None
    }

    pub(crate) fn training_home_gate(&self, player: PlayerId, tier: u8) -> Option<ValidationError> {
        let config = self.config.balance.skirmish.as_ref()?;
        let need = config.strategic_home_datacenter;
        let gated = if self.config.balance.mind.is_some() {
            3
        } else {
            self.config.balance.final_tier
        };
        if tier != gated || need == 0 {
            return None;
        }
        let built = self
            .state
            .locations
            .iter()
            .find(|b| {
                (if self.config.balance.war().is_some() {
                    self.player_state(player).ok().and_then(|p| p.capital) == Some(b.location_id)
                } else {
                    b.homeworld_of == Some(player)
                }) && b.controller == Some(player)
            })
            .map_or(0, |b| {
                infrastructure_family_level(&b.infrastructure, InfrastructureKind::Datacenter)
            });
        (built < need).then(|| {
            ValidationError::new(
                "home_datacenter_level",
                format!("Strategic needs a level {need} capital datacenter (have {built})"),
            )
        })
    }

    fn apply_start_training_run(
        &mut self,
        player_id: PlayerId,
        target_tier: u8,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if !(2..=self.config.balance.final_tier.min(5)).contains(&target_tier) {
            return Err(ValidationError {
                code: "invalid_target_tier".to_owned(),
                message: if self.config.balance.final_tier == 5 {
                    "training targets must be between tiers 2 and 5".into()
                } else {
                    format!("Training ends at tier {}", self.config.balance.final_tier)
                },
            });
        }

        let player = self.player_state(player_id)?;
        if player.training.is_some() {
            return Err(ValidationError {
                code: "training_already_active".to_owned(),
                message: "a training run is already active for this player".to_owned(),
            });
        }

        if target_tier != player.model_tier.saturating_add(1) {
            return Err(ValidationError {
                code: "invalid_tier_progression".to_owned(),
                message: "training runs must target the next unlocked tier".to_owned(),
            });
        }

        let preview = self
            .config
            .balance
            .training(target_tier, player.research.models_level);
        if let Some(error) = self.training_home_gate(player_id, target_tier) {
            return Err(error);
        }
        let required_training_throughput = preview.required_throughput;
        if self.config.balance.automatic_priority {
            let available = player.free_compute();
            if available < required_training_throughput {
                return Err(ValidationError::new(
                    "insufficient_training_budget",
                    format!(
                        "Needs {} more throughput",
                        required_training_throughput - available
                    ),
                ));
            }
        } else if player.throughput.reserved_for_training < required_training_throughput {
            return Err(ValidationError {
                code: "insufficient_training_budget".to_owned(),
                message: format_reserved_throughput_shortfall(
                    "training",
                    player.throughput.reserved_for_training,
                    required_training_throughput,
                ),
            });
        }

        let owned_worlds = self.training_worlds(player_id);
        let minimum_worlds = preview.minimum_worlds;
        if owned_worlds < minimum_worlds {
            return Err(ValidationError {
                code: "insufficient_owned_worlds".to_owned(),
                message: if self.config.balance.automatic_priority {
                    format!("Needs {minimum_worlds} relay-connected worlds (have {owned_worlds})")
                } else {
                    format!(
                        "training tier {target_tier} requires control of at least {minimum_worlds} worlds"
                    )
                },
            });
        }

        if !(self.player_has_research_site(player_id)
            || target_tier == 5 && self.config.balance.mind.is_some())
        {
            return Err(ValidationError {
                code: "missing_training_site".to_owned(),
                message: "training requires at least one owned world with an operational command nexus and datacenter"
                    .to_owned(),
            });
        }

        let ascension_site_location_id = if target_tier >= 5 {
            Some(self.select_ascension_site(player_id).ok_or_else(|| ValidationError::new(
                "missing_ascension_site",
                if self.config.balance.mind.is_some() {
                    "Connect a world with a working ascension complex."
                } else {
                    "Tier 5 needs a connected world with a working command nexus and datacenter."
                },
            ))?)
        } else {
            None
        };
        self.pay_setup(player_id, &self.training_cost(target_tier))?;
        let required_ticks = preview.required_ticks;
        let player = self.player_state_mut(player_id)?;
        player.training = Some(crate::TrainingRunState {
            exposure_used: false,
            stalled: false,
            target_tier,
            progress_ticks: 0,
            required_ticks,
            required_training_throughput,
            ascension_site_location_id,
        });

        let mut events = vec![EventKind::TrainingRunStarted {
            target_tier,
            required_training_throughput,
            required_ticks,
        }];
        if let Some(location_id) = ascension_site_location_id {
            if self.config.balance.mind.is_some() {
                for opponent in self
                    .state
                    .players
                    .iter_mut()
                    .filter(|p| p.player_id != player_id)
                {
                    if !opponent.visibility.announced_sites.contains(&location_id) {
                        opponent.visibility.announced_sites.push(location_id);
                    }
                }
            }
            events.push(EventKind::AscensionStarted {
                player_id,
                location_id,
                required_training_throughput,
                required_ticks,
            });
        }

        Ok(events)
    }

    fn apply_start_research_project(
        &mut self,
        player_id: PlayerId,
        branch: ResearchBranch,
        target_level: u8,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if !(1..=3).contains(&target_level) {
            return Err(ValidationError {
                code: "invalid_target_level".to_owned(),
                message: "research targets must be between levels 1 and 3".to_owned(),
            });
        }

        let player = self.player_state(player_id)?;
        if player.research.active_project.is_some() {
            return Err(ValidationError {
                code: "research_already_active".to_owned(),
                message: "a research project is already active for this player".to_owned(),
            });
        }

        let current_level = player.research.level_for(branch);
        if target_level != current_level.saturating_add(1) {
            return Err(ValidationError {
                code: "invalid_research_progression".to_owned(),
                message: "research projects must target the next unlocked level".to_owned(),
            });
        }

        let preview = if let ResearchBranch::Technology(track) = branch {
            let (level, _) = self.research_rule(track, target_level)?;
            if let Some(error) = self.research_blocker(player, track, target_level) {
                return Err(error);
            }
            crate::ResearchPreview {
                required_ticks: level.ticks,
                required_throughput: level.throughput,
            }
        } else {
            if self.config.balance.mind.is_some() {
                return Err(ValidationError::new(
                    "unknown_track",
                    "Choose a research track offered in this match",
                ));
            }
            research_preview(target_level)
        };
        let required_research_throughput = preview.required_throughput;
        if self.config.balance.mind.is_none()
            && player.throughput.reserved_for_research < required_research_throughput
        {
            return Err(ValidationError {
                code: "insufficient_research_budget".to_owned(),
                message: format_reserved_throughput_shortfall(
                    "research",
                    player.throughput.reserved_for_research,
                    required_research_throughput,
                ),
            });
        }

        if !self.player_has_research_site(player_id) {
            return Err(ValidationError {
                code: "missing_research_site".to_owned(),
                message: "research requires at least one owned world with an operational command nexus and datacenter"
                    .to_owned(),
            });
        }

        if let ResearchBranch::Technology(track) = branch {
            let cost = self.research_rule(track, target_level)?.0.cost.clone();
            self.pay_setup(player_id, &cost)?;
        }
        let required_ticks = preview.required_ticks;
        let player = self.player_state_mut(player_id)?;
        player.research.active_project = Some(crate::ResearchProjectState {
            paused: false,
            branch,
            target_level,
            progress_ticks: 0,
            required_ticks,
            required_research_throughput,
        });

        Ok(vec![EventKind::ResearchProjectStarted {
            branch,
            target_level,
            required_research_throughput,
            required_ticks,
        }])
    }

    // A seat can first see a fleet at impact. Allocate one local id for all the events
    // it actually witnessed during that arrival, without exposing the global craft id.
    pub(crate) fn arrival_contact(&mut self, event: usize, seat: usize) -> Option<u32> {
        let arrival = self
            .seat_events
            .arrivals
            .iter_mut()
            .find(|a| a.events.contains(&event))?;
        let viewer = &mut self.state.players[seat];
        Some(
            *arrival.contacts.entry(viewer.player_id).or_insert_with(|| {
                let next = &mut viewer.visibility.last_contact_id;
                *next = next.saturating_add(1);
                *next
            }),
        )
    }

    fn handle_arrived_transit(&mut self, transit: TransitState) {
        self.event_log.push(EventRecord {
            tick_id: self.state.tick_id,
            player_id: Some(transit.player_id),
            kind: EventKind::TransitArrived {
                transit_id: transit.transit_id,
                destination_id: transit.destination_id,
                kind: transit.kind.clone(),
            },
        });

        match transit.kind {
            TransitKind::StrategicStrike if transit.salvo.is_some() => self.arrive_salvo(&transit),
            TransitKind::Fleet => self.arrive_fleet(&transit),
            TransitKind::Survey => {
                self.record_survey(transit.player_id, transit.destination_id);
                if let Ok(player) = self.player_state_mut(transit.player_id) {
                    player.visibility.mark_surveyed(transit.destination_id);
                }
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: Some(transit.player_id),
                    kind: EventKind::LocationSurveyed {
                        location_id: transit.destination_id,
                    },
                });
            }
            TransitKind::Pacification => {
                if let Ok(events) =
                    self.resolve_pacification_arrival(transit.player_id, transit.destination_id)
                {
                    if self.private_intel() {
                        self.record_survey(transit.player_id, transit.destination_id);
                    }
                    for kind in events {
                        self.event_log.push(EventRecord {
                            tick_id: self.state.tick_id,
                            player_id: Some(transit.player_id),
                            kind,
                        });
                    }
                }
            }
            TransitKind::Claim => {
                let result = self.resolve_claim_arrival(transit.player_id, transit.destination_id);
                if self.private_intel() {
                    self.record_survey(transit.player_id, transit.destination_id);
                }
                let events = match result {
                    Ok(events) => events,
                    Err(error) if self.config.balance.spatial => vec![EventKind::ClaimFailed {
                        location_id: transit.destination_id,
                        reason: error.message,
                    }],
                    Err(_) => Vec::new(),
                };
                for kind in events {
                    if let EventKind::LocationClaimed { location_id, .. } = kind
                        && self.config.balance.skirmish.is_some()
                    {
                        let crowd = self.private_intel();
                        let witnesses: Vec<_> = self
                            .state
                            .players
                            .iter()
                            .filter(|p| {
                                !crowd
                                    || self
                                        .sensors(p.player_id)
                                        .is_some_and(|r| self.sees_body(&r, location_id))
                            })
                            .map(|p| p.player_id)
                            .collect();
                        for observer in self
                            .state
                            .players
                            .iter_mut()
                            .filter(|p| witnesses.contains(&p.player_id))
                        {
                            if let Some(i) = observer.visibility.surveys.get_mut(&location_id) {
                                if i.owner != Some(transit.player_id) {
                                    i.observed_tick = None;
                                }
                                i.owner = Some(transit.player_id);
                                i.connected = true;
                            }
                        }
                        for observer in &self.state.players {
                            if observer.player_id != transit.player_id
                                && witnesses.contains(&observer.player_id)
                                && (observer
                                    .visibility
                                    .surveyed_location_ids
                                    .contains(&location_id)
                                    || self
                                        .sensors(observer.player_id)
                                        .is_some_and(|s| self.sees_body(&s, location_id)))
                            {
                                self.event_log.push(EventRecord {
                                    tick_id: self.state.tick_id,
                                    player_id: Some(observer.player_id),
                                    kind: EventKind::RivalClaimed { location_id },
                                });
                            }
                        }
                    }
                    self.event_log.push(EventRecord {
                        tick_id: self.state.tick_id,
                        player_id: Some(transit.player_id),
                        kind,
                    });
                }
            }
            TransitKind::Raid | TransitKind::Assault if transit.force.is_some() => {
                self.resolve_conflict_arrival(&transit);
            }
            TransitKind::Raid => {}
            TransitKind::Assault => {
                if let Ok(events) = self.resolve_assault_arrival(
                    transit.player_id,
                    transit.origin_id,
                    transit.destination_id,
                ) {
                    for kind in events {
                        self.event_log.push(EventRecord {
                            tick_id: self.state.tick_id,
                            player_id: Some(transit.player_id),
                            kind,
                        });
                    }
                }
            }
            TransitKind::StrategicStrike => {
                if let Ok(events) = self.resolve_strategic_strike_arrival(
                    transit.player_id,
                    transit.origin_id,
                    transit.destination_id,
                ) {
                    for kind in events {
                        self.event_log.push(EventRecord {
                            tick_id: self.state.tick_id,
                            player_id: Some(transit.player_id),
                            kind,
                        });
                    }
                }
            }
        }
    }

    pub(crate) fn validate_transit_destination(
        &self,
        player_id: PlayerId,
        destination_location_id: u32,
        kind: &TransitKind,
    ) -> Result<(), ValidationError> {
        let conflict_order = self.config.balance.conflict().is_some()
            && matches!(kind, TransitKind::Raid | TransitKind::Assault);
        if conflict_order && self.is_solo_match() {
            return Err(ValidationError::new(
                "conflict_unavailable",
                "Raids and assaults are unavailable in solo play.",
            ));
        }
        if self.config.balance.skirmish.is_some()
            && (conflict_order || matches!(kind, TransitKind::Claim | TransitKind::Pacification))
            && !self
                .player_state(player_id)?
                .visibility
                .surveyed_location_ids
                .contains(&destination_location_id)
        {
            return Err(ValidationError::new(
                "location_not_surveyed",
                "Survey this world before sending an expedition",
            ));
        }
        if self.config.balance.spatial {
            if self.state.transits.iter().any(|t| {
                t.player_id == player_id
                    && t.destination_id == destination_location_id
                    && &t.kind == kind
            }) {
                return Err(ValidationError::new(
                    "already_in_flight",
                    "An expedition is already on its way",
                ));
            }
            if *kind == TransitKind::Survey
                && !(self.config.balance.war().is_some()
                    && self
                        .player_state(player_id)?
                        .visibility
                        .surveys
                        .get(&destination_location_id)
                        .is_none_or(|i| {
                            i.observed_tick.is_none() || i.owner.is_some_and(|p| p != player_id)
                        })
                    && !self
                        .sensors(player_id)
                        .is_some_and(|s| self.sees_body(&s, destination_location_id)))
                && self
                    .player_state(player_id)?
                    .visibility
                    .surveyed_location_ids
                    .contains(&destination_location_id)
            {
                return Err(ValidationError::new(
                    "already_surveyed",
                    "This world has already been surveyed",
                ));
            }
        }
        match kind {
            TransitKind::Raid | TransitKind::Assault if conflict_order => {
                let target = self.location_state(destination_location_id)?;
                let known_owner = if self.config.balance.war().is_some() {
                    self.known_defenders(
                        player_id,
                        target,
                        self.sensors(player_id)
                            .is_some_and(|s| self.sees_body(&s, destination_location_id)),
                    )
                    .and_then(|i| i.owner)
                } else {
                    target.controller
                };
                if known_owner.is_none_or(|id| id == player_id) {
                    return Err(ValidationError::new(
                        "not_rival_world",
                        if self.state.players.len() > 2 {
                            "Choose a world held by an opponent"
                        } else {
                            "Choose a world held by the rival"
                        },
                    ));
                }
                if *kind == TransitKind::Raid {
                    if self.config.balance.war().is_none()
                        && target.homeworld_of.is_some()
                        && !self.public_sequence_site(destination_location_id)
                    {
                        return Err(ValidationError::new(
                            "homeworld_hub",
                            "The homeworld is the relay hub and cannot be raided",
                        ));
                    }
                    if self.config.balance.war().is_none() && target.relay_restore_at.is_some() {
                        return Err(ValidationError::new(
                            "already_cut",
                            "This relay is already cut",
                        ));
                    }
                } else if self.expedition_strength(player_id) == 0 {
                    return Err(ValidationError::new(
                        "no_assault_force",
                        "Build military works on a connected world first",
                    ));
                }
                Ok(())
            }
            TransitKind::Raid => Err(ValidationError::new(
                "conflict_unavailable",
                "Relay raids are unavailable in this scenario",
            )),
            TransitKind::Fleet => Err(ValidationError::new(
                "fleet_order",
                "Select the units to send.",
            )),
            TransitKind::Survey => Ok(()),
            TransitKind::Pacification => {
                if !self.config.balance.allow_pacification {
                    return Err(ValidationError::new(
                        "pacification_unavailable",
                        "Hostile remnants cannot be cleared in this scenario",
                    ));
                }
                let location = self.location_state(destination_location_id)?;
                let known = self
                    .player_state(player_id)?
                    .visibility
                    .surveys
                    .get(&destination_location_id)
                    .filter(|_| self.private_intel());
                let neutral = known.map_or(location.territory == TerritoryState::Neutral, |i| {
                    i.owner.is_none() && !i.destroyed
                });
                let remnant = known
                    .and_then(|i| i.remnant)
                    .unwrap_or(location.hostile_remnant.is_some());
                if !neutral {
                    return Err(ValidationError {
                        code: "location_not_neutral".to_owned(),
                        message: "pacification is currently limited to neutral worlds".to_owned(),
                    });
                }

                if !self
                    .player_state(player_id)?
                    .visibility
                    .surveyed_location_ids
                    .contains(&destination_location_id)
                {
                    return Err(ValidationError {
                        code: "location_not_surveyed".to_owned(),
                        message: "pacification requires a previously surveyed destination"
                            .to_owned(),
                    });
                }

                if !remnant {
                    return Err(ValidationError {
                        code: "no_hostile_remnant".to_owned(),
                        message: "pacification requires a hostile remnant at the destination"
                            .to_owned(),
                    });
                }

                Ok(())
            }
            TransitKind::Claim => {
                let location = self.location_state(destination_location_id)?;
                let known = self
                    .player_state(player_id)?
                    .visibility
                    .surveys
                    .get(&destination_location_id)
                    .filter(|_| self.private_intel());
                let neutral = known.map_or(location.territory == TerritoryState::Neutral, |i| {
                    i.owner.is_none() && !i.destroyed
                });
                let remnant = known
                    .and_then(|i| i.remnant)
                    .unwrap_or(location.hostile_remnant.is_some());
                if !neutral {
                    return Err(ValidationError {
                        code: "location_not_claimable".to_owned(),
                        message: "claim expeditions require an unclaimed neutral world".to_owned(),
                    });
                }

                if !self
                    .player_state(player_id)?
                    .visibility
                    .surveyed_location_ids
                    .contains(&destination_location_id)
                {
                    return Err(ValidationError {
                        code: "location_not_surveyed".to_owned(),
                        message: "claiming requires a previously surveyed destination".to_owned(),
                    });
                }

                if remnant {
                    return Err(ValidationError {
                        code: "hostile_remnant_present".to_owned(),
                        message: if self.config.balance.allow_pacification {
                            if self.config.balance.skirmish.is_some() {
                                "Send a pacification expedition before claiming this world"
                            } else {
                                "claiming requires hostile remnants to be cleared first"
                            }
                        } else {
                            "A hostile remnant prevents colonization"
                        }
                        .to_owned(),
                    });
                }

                Ok(())
            }
            TransitKind::Assault => {
                let location = self.location_state(destination_location_id)?;
                if location.territory == TerritoryState::Contested {
                    return Err(ValidationError {
                        code: "location_already_contested".to_owned(),
                        message:
                            "assault cannot be queued for a destination that is already contested"
                                .to_owned(),
                    });
                }

                if !self
                    .player_state(player_id)?
                    .visibility
                    .surveyed_location_ids
                    .contains(&destination_location_id)
                {
                    return Err(ValidationError {
                        code: "location_not_surveyed".to_owned(),
                        message: "assault requires a previously surveyed destination".to_owned(),
                    });
                }

                if location.hostile_remnant.is_some() {
                    return Err(ValidationError {
                        code: "hostile_remnant_present".to_owned(),
                        message:
                            "assault expeditions currently require hostile remnants to be cleared first"
                                .to_owned(),
                    });
                }

                if location.controller == Some(player_id)
                    && location.territory == TerritoryState::Owned
                {
                    return Err(ValidationError {
                        code: "location_already_controlled".to_owned(),
                        message: "assault requires a non-owned destination".to_owned(),
                    });
                }

                if location.controller.is_none() {
                    return Err(ValidationError {
                        code: "destination_not_enemy_controlled".to_owned(),
                        message:
                            "assault expeditions currently require an enemy-controlled destination"
                                .to_owned(),
                    });
                }

                Ok(())
            }
            TransitKind::StrategicStrike => {
                let location = self.location_state(destination_location_id)?;
                if !self
                    .player_state(player_id)?
                    .visibility
                    .surveyed_location_ids
                    .contains(&destination_location_id)
                {
                    return Err(ValidationError {
                        code: "location_not_surveyed".to_owned(),
                        message: "strategic strikes require a previously surveyed destination"
                            .to_owned(),
                    });
                }

                if location.territory == TerritoryState::Destroyed {
                    return Err(ValidationError {
                        code: "location_already_destroyed".to_owned(),
                        message: "strategic strikes cannot target a destroyed world".to_owned(),
                    });
                }

                if location.controller == Some(player_id) {
                    return Err(ValidationError {
                        code: "location_already_controlled".to_owned(),
                        message: "strategic strikes require a non-owned destination".to_owned(),
                    });
                }

                if location.controller.is_none() {
                    return Err(ValidationError {
                        code: "destination_not_enemy_controlled".to_owned(),
                        message:
                            "strategic strikes currently require an enemy-controlled destination"
                                .to_owned(),
                    });
                }

                Ok(())
            }
        }
    }

    fn resolve_pacification_arrival(
        &mut self,
        player_id: PlayerId,
        destination_location_id: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        {
            let location = self.location_state_mut(destination_location_id)?;
            if location.territory != TerritoryState::Neutral {
                return Err(ValidationError {
                    code: "location_not_neutral".to_owned(),
                    message: "pacification arrivals require a neutral destination".to_owned(),
                });
            }

            if location.hostile_remnant.is_none() {
                return Err(ValidationError {
                    code: "no_hostile_remnant".to_owned(),
                    message: "pacification arrival found no hostile remnant to clear".to_owned(),
                });
            }

            location.hostile_remnant = None;
        }
        if let Ok(player) = self.player_state_mut(player_id) {
            player.visibility.mark_surveyed(destination_location_id);
        }

        if self.config.balance.skirmish.is_some() {
            return Ok(vec![EventKind::HostileRemnantCleared {
                location_id: destination_location_id,
            }]);
        }
        Ok(vec![
            EventKind::HostileRemnantCleared {
                location_id: destination_location_id,
            },
            EventKind::LocationSurveyed {
                location_id: destination_location_id,
            },
        ])
    }

    fn resolve_claim_arrival(
        &mut self,
        player_id: PlayerId,
        destination_location_id: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let wear = self.config.balance.wear.clone();
        {
            let location = self.location_state_mut(destination_location_id)?;
            if location.territory != TerritoryState::Neutral || location.controller.is_some() {
                return Err(ValidationError {
                    code: "location_not_claimable".to_owned(),
                    message: "claim arrival found a destination that is no longer claimable"
                        .to_owned(),
                });
            }

            if location.hostile_remnant.is_some() {
                return Err(ValidationError {
                    code: "hostile_remnant_present".to_owned(),
                    message: "claim arrival cannot secure a world with active hostile remnants"
                        .to_owned(),
                });
            }

            location.territory = TerritoryState::Owned;
            location.controller = Some(player_id);
            location.relay_status = RelayStatus::Connected;
            ensure_colony_infrastructure(location, &wear);
        }

        self.state.recompute_economy(&self.config.balance);
        if let Ok(player) = self.player_state_mut(player_id) {
            player.visibility.mark_surveyed(destination_location_id);
        }

        let mut events = vec![EventKind::LocationClaimed {
            location_id: destination_location_id,
            player_id,
        }];
        events.extend(self.economy_updated_events());
        Ok(events)
    }

    fn resolve_assault_arrival(
        &mut self,
        player_id: PlayerId,
        origin_location_id: u32,
        destination_location_id: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let attack_strength = {
            let origin = self.controlled_location_state(player_id, origin_location_id)?;
            self.assault_strength(player_id, origin)
        };
        let defender_id = {
            let location = self.location_state(destination_location_id)?;
            if location.controller == Some(player_id) && location.territory == TerritoryState::Owned
            {
                return Err(ValidationError {
                    code: "location_already_controlled".to_owned(),
                    message:
                        "assault arrival found a destination already controlled by the attacker"
                            .to_owned(),
                });
            }

            if location.controller.is_none() {
                return Err(ValidationError {
                    code: "destination_not_enemy_controlled".to_owned(),
                    message: "assault arrival requires an enemy-controlled destination".to_owned(),
                });
            }

            location.controller
        };

        let defender_id = defender_id.expect("enemy-controlled destination should have a defender");
        let defense_strength = {
            let destination = self.location_state(destination_location_id)?;
            self.defense_strength(defender_id, destination)
        };

        if attack_strength <= defense_strength {
            return Ok(vec![EventKind::AssaultRepelled {
                location_id: destination_location_id,
                attacker_id: player_id,
                defender_id,
            }]);
        }

        let takeover_ticks = takeover_duration_ticks(
            player_id,
            defender_id,
            attack_strength,
            defense_strength,
            &self.state,
        );

        {
            let location = self.location_state_mut(destination_location_id)?;
            location.territory = TerritoryState::Contested;
            crate::state::push_unique_sorted_player_id(&mut location.contesting_players, player_id);
            location.takeover_attacker = Some(player_id);
            location.takeover_ticks_remaining = takeover_ticks;
            location.pacification_ticks_remaining = 0;
        }

        if let Ok(attacker) = self.player_state_mut(player_id) {
            attacker.visibility.mark_contested(destination_location_id);
        }
        if let Ok(defender) = self.player_state_mut(defender_id) {
            defender.visibility.mark_contested(destination_location_id);
        }

        self.state.recompute_economy(&self.config.balance);

        let mut events = vec![EventKind::LocationContested {
            location_id: destination_location_id,
            attacker_id: player_id,
            defender_id: Some(defender_id),
        }];
        events.extend(self.economy_updated_events());
        Ok(events)
    }

    fn resolve_strategic_strike_arrival(
        &mut self,
        player_id: PlayerId,
        origin_location_id: u32,
        destination_location_id: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let strike_strength = {
            let origin = self.controlled_location_state(player_id, origin_location_id)?;
            self.strategic_strike_strength(player_id, origin)
        };

        let (defender_id, intercepted) = {
            let location = self.location_state(destination_location_id)?;
            if location.territory == TerritoryState::Destroyed {
                return Err(ValidationError {
                    code: "location_already_destroyed".to_owned(),
                    message: "strategic strike arrival found a world already destroyed".to_owned(),
                });
            }

            let defender_id = location.controller.ok_or(ValidationError {
                code: "destination_not_enemy_controlled".to_owned(),
                message: "strategic strike arrival requires an enemy-controlled destination"
                    .to_owned(),
            })?;

            if defender_id == player_id {
                return Err(ValidationError {
                    code: "location_already_controlled".to_owned(),
                    message:
                        "strategic strike arrival found a destination controlled by the attacker"
                            .to_owned(),
                });
            }

            let intercepted =
                self.strategic_strike_defense_strength(defender_id, location) >= strike_strength;

            (defender_id, intercepted)
        };

        if intercepted {
            return Ok(vec![EventKind::StrategicStrikeIntercepted {
                location_id: destination_location_id,
                attacker_id: player_id,
                defender_id,
            }]);
        }

        {
            let location = self.location_state_mut(destination_location_id)?;
            location.destroy();
        }

        self.state.recompute_economy(&self.config.balance);

        let mut events = vec![EventKind::LocationDestroyed {
            location_id: destination_location_id,
            attacker_id: player_id,
            defender_id,
        }];
        events.extend(self.economy_updated_events());

        if let Some(winner) = self.military_conquest_winner() {
            self.state.victory = crate::VictoryState::Won { winner };
            events.push(EventKind::VictoryDeclared {
                winner,
                reason: "military_conquest".to_owned(),
            });
        }

        Ok(events)
    }

    pub(crate) fn player_state(
        &self,
        player_id: PlayerId,
    ) -> Result<&crate::PlayerState, ValidationError> {
        self.state
            .players
            .iter()
            .find(|player| player.player_id == player_id)
            .ok_or(ValidationError {
                code: "unknown_player".to_owned(),
                message: "command references a player that does not exist in the session"
                    .to_owned(),
            })
    }

    fn player_state_mut(
        &mut self,
        player_id: PlayerId,
    ) -> Result<&mut crate::PlayerState, ValidationError> {
        self.state
            .players
            .iter_mut()
            .find(|player| player.player_id == player_id)
            .ok_or(ValidationError {
                code: "unknown_player".to_owned(),
                message: "command references a player that does not exist in the session"
                    .to_owned(),
            })
    }

    pub(crate) fn location_state(
        &self,
        location_id: u32,
    ) -> Result<&LocationState, ValidationError> {
        self.state
            .locations
            .iter()
            .find(|location| location.location_id == location_id)
            .ok_or(ValidationError {
                code: "unknown_location".to_owned(),
                message: "command references a location that does not exist in the session"
                    .to_owned(),
            })
    }

    fn refresh_contacts(&mut self) {
        if self.config.balance.skirmish.is_none() {
            return;
        }
        for index in 0..self.state.players.len() {
            let id = self.state.players[index].player_id;
            let sensors = self.sensors(id).expect("skirmish has sensors");
            if self.config.balance.war().is_some() {
                let observed = self
                    .state
                    .locations
                    .iter()
                    .filter(|l| self.sees_body(&sensors, l.location_id))
                    .map(|l| (l.location_id, self.military_intel(l)))
                    .collect::<Vec<_>>();
                self.state.players[index]
                    .visibility
                    .surveys
                    .extend(observed);
            }
            let viewer = &self.state.players[index];
            let mut sightings = Vec::new();
            for location in &self.state.locations {
                if location.controller.is_none()
                    || location.controller == Some(id)
                    || viewer
                        .visibility
                        .sighted_rival_worlds
                        .contains(&location.location_id)
                {
                    continue;
                }
                if !self.private_intel()
                    && viewer
                        .visibility
                        .surveyed_location_ids
                        .contains(&location.location_id)
                    || self.sees_body(&sensors, location.location_id)
                {
                    sightings.push((
                        location.location_id,
                        location.homeworld_of == location.controller,
                    ));
                }
            }
            let incoming = |t: &TransitState| {
                self.config.balance.war().is_some()
                    && matches!(t.kind, TransitKind::Raid | TransitKind::Fleet)
                    && t.player_id != id
                    && self
                        .state
                        .locations
                        .iter()
                        .any(|l| l.location_id == t.destination_id && l.controller == Some(id))
            };
            let craft: Vec<_> = self
                .state
                .transits
                .iter()
                .enumerate()
                .filter(|(_, t)| {
                    (!t.contact_ids.contains_key(&id) || (incoming(t) && !t.warned.contains(&id)))
                        && (t.salvo.is_some() || t.player_id == id || self.sees_craft(&sensors, t))
                })
                .map(|(i, t)| (i, incoming(t)))
                .collect();
            let relay = self.surveyed_training_relay(id);
            let known = &mut self.state.players[index].visibility;
            if known.tracked_training_relay != relay {
                known.tracked_training_relay = relay;
                if let Some(location_id) = relay {
                    self.event_log.push(EventRecord {
                        tick_id: self.state.tick_id,
                        player_id: Some(id),
                        kind: EventKind::TrainingRelayLocated { location_id },
                    });
                }
            }
            for (world, home) in sightings {
                known.sighted_rival_worlds.push(world);
                if home && self.scenario.player_ids.len() <= 2 {
                    known.rival_home = Some(world);
                }
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: Some(id),
                    kind: EventKind::RivalSighted {
                        source: None,
                        location_id: Some(world),
                    },
                });
            }
            for (i, incoming) in craft {
                let known = &mut self.state.players[index].visibility;
                let transit = &mut self.state.transits[i];
                transit.contact_ids.entry(id).or_insert_with(|| {
                    known.last_contact_id = known.last_contact_id.saturating_add(1);
                    known.last_contact_id
                });
                if incoming {
                    transit.warned.push(id);
                }
                let transit = &self.state.transits[i];
                if transit.player_id == id || transit.salvo.is_some() {
                    continue;
                }
                if self.config.balance.war().is_some() {
                    let contact = transit.contact_ids[&id];
                    self.event_log.push(EventRecord {
                        tick_id: self.state.tick_id,
                        player_id: Some(id),
                        kind: EventKind::CraftSighted {
                            source: Some(transit.player_id),
                            contact,
                            kind: transit.kind.clone(),
                            destination: transit.destination_id,
                            incoming,
                        },
                    });
                    continue;
                }
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: Some(id),
                    kind: if let Some(strength) = transit.force
                        && let Some(rules) = self.config.balance.conflict()
                        && let Some(target) = self.state.locations.iter().find(|l| {
                            l.location_id == transit.destination_id && l.controller == Some(id)
                        }) {
                        EventKind::RivalIncoming {
                            source: (self.state.players.len() > 2).then_some(transit.player_id),
                            location_id: transit.destination_id,
                            kind: transit.kind.clone(),
                            strength,
                            defence: if transit.kind == TransitKind::Raid {
                                self.garrison(rules, target)
                            } else {
                                self.defence(rules, target)
                            },
                        }
                    } else {
                        EventKind::RivalSighted {
                            source: (self.state.players.len() > 2).then_some(transit.player_id),
                            location_id: None,
                        }
                    },
                });
            }
        }
    }

    fn refresh_visibility(&mut self) {
        for player in &mut self.state.players {
            let owned_location_ids: Vec<u32> = self
                .state
                .locations
                .iter()
                .filter(|location| {
                    location.controller == Some(player.player_id)
                        && location.territory == TerritoryState::Owned
                })
                .map(|location| location.location_id)
                .collect();
            let contested_location_ids: Vec<u32> = self
                .state
                .locations
                .iter()
                .filter(|location| {
                    location.territory == TerritoryState::Contested
                        && (location.controller == Some(player.player_id)
                            || location.contesting_players.contains(&player.player_id))
                })
                .map(|location| location.location_id)
                .collect();

            player
                .visibility
                .refresh_owned_and_contested(&owned_location_ids, &contested_location_ids);
        }
    }

    pub(crate) fn select_ascension_site(&self, player_id: PlayerId) -> Option<u32> {
        self.state
            .locations
            .iter()
            .find(|location| self.is_valid_ascension_site(player_id, location.location_id))
            .map(|location| location.location_id)
    }

    fn is_valid_ascension_site(&self, player_id: PlayerId, location_id: u32) -> bool {
        if self.config.balance.mind.is_some() {
            return self.working_complex(player_id, location_id)
                && self
                    .location_state(location_id)
                    .is_ok_and(|l| l.economy.connected_to_empire);
        }
        self.state.locations.iter().any(|location| {
            location.location_id == location_id
                && location.controller == Some(player_id)
                && location.territory == TerritoryState::Owned
                && location.economy.connected_to_empire
                && location.infrastructure.iter().any(|infrastructure| {
                    infrastructure.kind == InfrastructureKind::CommandNexus
                        && infrastructure.condition != InfrastructureCondition::Offline
                })
                && location.infrastructure.iter().any(|infrastructure| {
                    infrastructure.kind == InfrastructureKind::Datacenter
                        && infrastructure.condition != InfrastructureCondition::Offline
                })
        })
    }

    pub(crate) fn training_worlds(&self, player_id: PlayerId) -> usize {
        self.state
            .locations
            .iter()
            .filter(|l| {
                l.controller == Some(player_id)
                    && l.territory == TerritoryState::Owned
                    && (!self.config.balance.automatic_priority || l.economy.connected_to_empire)
            })
            .count()
    }

    fn update_training_priority(&mut self) {
        if !self.config.balance.automatic_priority {
            return;
        }
        if self.config.balance.mind.is_some() {
            self.allocate_mind();
            return;
        }
        for i in 0..self.state.players.len() {
            let worlds = self.training_worlds(self.state.players[i].player_id);
            let player = &mut self.state.players[i];
            player.update_priority(&self.config.balance);
            let required = self
                .config
                .balance
                .training(2, player.research.models_level);
            let qualified = player
                .economy
                .usable_throughput
                .saturating_sub(player.throughput.reserved_for_model_upkeep)
                >= required.required_throughput;
            let step = if player.model_tier >= 2 {
                5
            } else if player.training.is_some() {
                4
            } else if worlds >= 2 && qualified {
                3
            } else if worlds >= 2 {
                2
            } else if player.visibility.surveyed_location_ids.len() > 1 {
                1
            } else {
                0
            };
            player.opening_steps = player.opening_steps.max(step);
            if let Some(run) = &mut player.training {
                let stalled = player.throughput.reserved_for_training
                    < run.required_training_throughput
                    || worlds
                        < self
                            .config
                            .balance
                            .training(run.target_tier, player.research.models_level)
                            .minimum_worlds;
                if run.stalled != stalled {
                    run.stalled = stalled;
                    self.event_log.push(EventRecord {
                        tick_id: self.state.tick_id,
                        player_id: Some(player.player_id),
                        kind: if stalled {
                            EventKind::TrainingStalled
                        } else {
                            EventKind::TrainingResumed
                        },
                    });
                }
            }
        }
    }

    fn advance_training_runs(&mut self) -> Vec<EventRecord> {
        if self.state.victory != crate::VictoryState::Ongoing {
            return Vec::new();
        }

        let mut events = Vec::new();
        // Simultaneous finishes in a skirmish use seeded initiative.
        let count = self.state.players.len();
        let initiative = if self.config.balance.skirmish.is_some() && count > 0 {
            (self.scenario.seed.0 % count as u64) as usize
        } else {
            0
        };
        for offset in 0..count {
            let index = (initiative + offset) % count;
            if self.state.victory != crate::VictoryState::Ongoing {
                break;
            }

            let player_id = self.state.players[index].player_id;
            let Some(training_snapshot) = self.state.players[index].training.clone() else {
                continue;
            };

            if training_snapshot.stalled {
                continue;
            }
            let owned_count = self.training_worlds(player_id);

            let insufficient_training_budget =
                self.state.players[index].throughput.reserved_for_training
                    < training_snapshot.required_training_throughput;
            let insufficient_available_throughput = self.state.players[index].throughput.available
                < training_snapshot.required_training_throughput;
            let insufficient_worlds = !(self.config.balance.is_full_match()
                && training_snapshot.target_tier == 5)
                && owned_count
                    < self
                        .config
                        .balance
                        .training(
                            training_snapshot.target_tier,
                            self.state.players[index].research.models_level,
                        )
                        .minimum_worlds;

            if training_snapshot.target_tier >= 5 && self.config.balance.mind.is_none() {
                let Some(location_id) = training_snapshot.ascension_site_location_id else {
                    self.state.players[index].training = None;
                    events.push(EventRecord {
                        tick_id: self.state.tick_id,
                        player_id: Some(player_id),
                        kind: EventKind::AscensionInterrupted {
                            player_id,
                            location_id: 0,
                            reason: "missing_site".to_owned(),
                        },
                    });
                    continue;
                };

                if insufficient_training_budget
                    || insufficient_available_throughput
                    || insufficient_worlds
                    || !self.is_valid_ascension_site(player_id, location_id)
                {
                    let reason =
                        if insufficient_training_budget || insufficient_available_throughput {
                            "throughput_below_threshold"
                        } else if insufficient_worlds {
                            "insufficient_owned_worlds"
                        } else {
                            "site_unavailable"
                        };
                    self.state.players[index].training = None;
                    events.push(EventRecord {
                        tick_id: self.state.tick_id,
                        player_id: Some(player_id),
                        kind: EventKind::AscensionInterrupted {
                            player_id,
                            location_id,
                            reason: reason.to_owned(),
                        },
                    });
                    continue;
                }
            } else if insufficient_training_budget
                || insufficient_available_throughput
                || insufficient_worlds
            {
                continue;
            }

            let player = &mut self.state.players[index];
            let Some(training) = player.training.as_mut() else {
                continue;
            };
            training.progress_ticks = training.progress_ticks.saturating_add(1);
            if training.progress_ticks < training.required_ticks {
                continue;
            }

            let achieved_tier = training.target_tier;
            player.model_tier = achieved_tier;
            player.training = None;
            events.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: Some(player_id),
                kind: EventKind::TrainingRunCompleted { achieved_tier },
            });

            if achieved_tier >= 5
                || (self.config.balance.skirmish.is_some()
                    && achieved_tier == self.config.balance.final_tier)
            {
                self.state.victory = crate::VictoryState::Won { winner: player_id };
                events.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: Some(player_id),
                    kind: EventKind::VictoryDeclared {
                        winner: player_id,
                        reason: if achieved_tier >= 5 {
                            "superintelligence_ascension"
                        } else {
                            "model_tier_reached"
                        }
                        .to_owned(),
                    },
                });
            }
        }

        events
    }

    fn advance_research_projects(&mut self) -> Vec<EventRecord> {
        let mut events = Vec::new();

        for index in 0..self.state.players.len() {
            let player_id = self.state.players[index].player_id;
            let Some(project_snapshot) = self.state.players[index].research.active_project.clone()
            else {
                continue;
            };

            let insufficient_research_budget =
                self.state.players[index].throughput.reserved_for_research
                    < project_snapshot.required_research_throughput;
            let insufficient_available_throughput = self.state.players[index].throughput.available
                < project_snapshot.required_research_throughput;

            if insufficient_research_budget
                || insufficient_available_throughput
                || !self.player_has_research_site(player_id)
            {
                continue;
            }

            let bonus = self.state.players[index].agent_bonus(
                self.config.balance.mind.as_ref(),
                crate::mind::AgentKind::ResearchDirector,
            );
            let player = &mut self.state.players[index];
            let Some(project) = player.research.active_project.as_mut() else {
                continue;
            };
            project.progress_ticks = project.progress_ticks.saturating_add(crate::mind::work(
                self.state.tick_id.0,
                1,
                100 + bonus,
            ));
            if project.progress_ticks < project.required_ticks {
                continue;
            }

            let branch = project.branch;
            let achieved_level = project.target_level;
            player.research.set_level(branch, achieved_level);
            player.research.active_project = None;

            events.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: Some(player_id),
                kind: EventKind::ResearchProjectCompleted {
                    branch,
                    achieved_level,
                },
            });
        }

        events
    }

    fn advance_command_collapse(&mut self) -> Vec<EventRecord> {
        if self.state.victory != crate::VictoryState::Ongoing || self.is_solo_match() {
            return Vec::new();
        }

        let active_nexus_by_player: Vec<(PlayerId, bool)> = self
            .state
            .players
            .iter()
            .map(|player| {
                (
                    player.player_id,
                    self.player_has_active_command_nexus(player.player_id),
                )
            })
            .collect();

        let mut events = Vec::new();
        let mut defeated_players = Vec::new();
        let mut collapse_winner = None;

        for index in 0..self.state.players.len() {
            let player_id = self.state.players[index].player_id;
            if !self.player_has_owned_presence(player_id) {
                if self.config.balance.war().is_none() {
                    continue;
                }
                if self.state.players[index].collapse != crate::CommandCollapseState::Defeated {
                    self.state.players[index].collapse =
                        crate::CommandCollapseState::Collapsing { ticks_remaining: 0 };
                }
            }
            let has_active_nexus = active_nexus_by_player
                .iter()
                .find(|(candidate_id, _)| *candidate_id == player_id)
                .map(|(_, has_active_nexus)| *has_active_nexus)
                .unwrap_or(false);

            match self.state.players[index].collapse.clone() {
                crate::CommandCollapseState::Stable => {
                    if !has_active_nexus {
                        let ticks_remaining = self.config.balance.war().map_or_else(
                            || {
                                collapse_countdown_ticks(
                                    self.state.players[index].research.resilience_level,
                                )
                            },
                            |w| u64::from(w.collapse),
                        );
                        self.state.players[index].collapse =
                            crate::CommandCollapseState::Collapsing { ticks_remaining };
                        events.push(EventRecord {
                            tick_id: self.state.tick_id,
                            player_id: Some(player_id),
                            kind: EventKind::CommandCollapseStarted {
                                player_id,
                                ticks_remaining,
                            },
                        });
                    }
                }
                crate::CommandCollapseState::Collapsing { ticks_remaining } => {
                    if has_active_nexus {
                        self.state.players[index].collapse = crate::CommandCollapseState::Stable;
                        events.push(EventRecord {
                            tick_id: self.state.tick_id,
                            player_id: Some(player_id),
                            kind: EventKind::CommandCollapseRecovered { player_id },
                        });
                    } else if ticks_remaining <= 1 {
                        let captor = self.state.players[index]
                            .capital
                            .and_then(|id| self.location_state(id).ok())
                            .and_then(|l| l.controller)
                            .filter(|&id| id != player_id);
                        self.state.players[index].collapse = crate::CommandCollapseState::Defeated;
                        self.state.players[index].training = None;
                        self.state.players[index].research.active_project = None;
                        self.state.players[index].agents.clear();
                        self.state.players[index].throughput.reserved_for_agents = 0;
                        self.state.players[index].throughput.reserved_for_training = 0;
                        self.state.players[index].throughput.reserved_for_research = 0;
                        defeated_players.push(player_id);
                        events.push(EventRecord {
                            tick_id: self.state.tick_id,
                            player_id: Some(player_id),
                            kind: EventKind::PlayerDefeated {
                                player_id,
                                captor,
                                reason: "command_collapse".to_owned(),
                            },
                        });
                        if let Some(winner) = self.remaining_non_defeated_player() {
                            collapse_winner = Some(winner);
                            break;
                        }
                    } else {
                        self.state.players[index].collapse =
                            crate::CommandCollapseState::Collapsing {
                                ticks_remaining: ticks_remaining - 1,
                            };
                    }
                }
                crate::CommandCollapseState::Defeated => {}
            }
        }

        if !defeated_players.is_empty() {
            for &id in &defeated_players {
                self.neutralize_defeated_player_assets(id);
            }
            let worlds = self.held_world_counts();
            for id in defeated_players {
                self.player_state_mut(id)
                    .unwrap()
                    .elimination_worlds
                    .clone_from(&worlds);
            }

            self.state.recompute_economy(&self.config.balance);
            for kind in self.economy_updated_events() {
                events.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: None,
                    kind,
                });
            }
        }

        if let Some(winner) = collapse_winner.or_else(|| {
            if self
                .state
                .players
                .iter()
                .any(|player| matches!(player.collapse, crate::CommandCollapseState::Defeated))
            {
                self.remaining_non_defeated_player()
            } else {
                None
            }
        }) {
            self.state.victory = crate::VictoryState::Won { winner };
            events.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: Some(winner),
                kind: EventKind::VictoryDeclared {
                    winner,
                    reason: "command_collapse".to_owned(),
                },
            });
        }

        events
    }

    pub(crate) fn held_world_counts(&self) -> Vec<usize> {
        self.state
            .players
            .iter()
            .map(|p| {
                self.state
                    .locations
                    .iter()
                    .filter(|l| {
                        l.controller == Some(p.player_id) && l.territory == TerritoryState::Owned
                    })
                    .count()
            })
            .collect()
    }

    fn player_has_active_command_nexus(&self, player_id: PlayerId) -> bool {
        if self.config.balance.war().is_some() {
            return self
                .player_state(player_id)
                .ok()
                .and_then(|p| p.capital)
                .and_then(|id| self.location_state(id).ok())
                .is_some_and(|l| l.controller == Some(player_id));
        }
        self.state.locations.iter().any(|location| {
            location.controller == Some(player_id)
                && location.territory == TerritoryState::Owned
                && location.infrastructure.iter().any(|infrastructure| {
                    infrastructure.kind == InfrastructureKind::CommandNexus
                        && infrastructure.condition != InfrastructureCondition::Offline
                })
        })
    }

    fn player_has_owned_presence(&self, player_id: PlayerId) -> bool {
        self.state.locations.iter().any(|location| {
            location.controller == Some(player_id)
                && location.territory != TerritoryState::Destroyed
        })
    }

    fn neutralize_defeated_player_assets(&mut self, player_id: PlayerId) {
        self.pending_commands
            .retain(|command| command.player_id != player_id);
        self.state
            .transits
            .retain(|transit| transit.player_id != player_id);

        let competitive = self.config.balance.war().is_some();
        if self.private_intel() {
            self.evacuate_blockades(player_id);
            for p in &mut self.state.players {
                for intel in p
                    .visibility
                    .surveys
                    .values_mut()
                    .filter(|i| i.owner == Some(player_id))
                {
                    intel.owner = None;
                    intel.capital = false;
                    intel.orbital_holder = None;
                    intel.remnant = Some(true);
                    intel.forces = Default::default();
                    intel.connected = false;
                }
            }
        }
        if competitive {
            let p = self.player_state_mut(player_id).unwrap();
            p.relocating = None;
        }
        for location in &mut self.state.locations {
            location
                .contesting_players
                .retain(|candidate_id| *candidate_id != player_id);
            if location
                .military
                .siege
                .as_ref()
                .is_some_and(|s| s.attacker == player_id)
            {
                location.military.siege = None;
            }
            if location.takeover_attacker == Some(player_id) {
                location.takeover_attacker = None;
                location.takeover_ticks_remaining = 0;
            }

            if location.controller == Some(player_id)
                && location.territory != TerritoryState::Destroyed
            {
                if competitive {
                    location.hostile_remnant = Some(crate::HostileRemnantSeed {
                        kind: crate::HostileRemnantKind::DormantMilitaryRuin,
                        threat_level: crate::ThreatLevel::Low,
                        holds_orbital_defenses: false,
                        holds_surface_defenses: true,
                    });
                    location.friction = Default::default();
                    location.relay_restore_at = None;
                }
                location.military = Default::default();
                location.territory = TerritoryState::Neutral;
                location.controller = None;
                location.relay_status = RelayStatus::Disconnected;
                location.contesting_players.clear();
                location.takeover_attacker = None;
                location.takeover_ticks_remaining = 0;
                location.infrastructure_projects.clear();
                location.pacification_ticks_remaining = 0;
                for infrastructure in &mut location.infrastructure {
                    if infrastructure.condition != InfrastructureCondition::Offline {
                        infrastructure.condition = InfrastructureCondition::Degraded;
                        infrastructure.wear = self.config.balance.wear.degraded;
                    }
                }
            }

            if location.territory == TerritoryState::Contested
                && location.takeover_attacker.is_none()
            {
                location.territory = if location.controller.is_some() {
                    TerritoryState::Owned
                } else {
                    TerritoryState::Neutral
                };
            }
        }
    }

    fn remaining_non_defeated_player(&self) -> Option<PlayerId> {
        let remaining_players: Vec<PlayerId> = self
            .state
            .players
            .iter()
            .filter(|player| {
                !matches!(player.collapse, crate::CommandCollapseState::Defeated)
                    && (self.state.players.len() > 2 && self.config.balance.war().is_some()
                        || self.player_has_owned_presence(player.player_id))
            })
            .map(|player| player.player_id)
            .collect();

        match remaining_players.as_slice() {
            [winner] => Some(*winner),
            _ => None,
        }
    }

    fn advance_takeover_resolution(&mut self) -> Vec<EventRecord> {
        if self.state.victory != crate::VictoryState::Ongoing {
            return Vec::new();
        }

        let mut captures = Vec::new();
        for location in &mut self.state.locations {
            if location.territory != TerritoryState::Contested {
                location.takeover_attacker = None;
                location.takeover_ticks_remaining = 0;
                continue;
            }

            if location.takeover_ticks_remaining == 0 {
                continue;
            }

            location.takeover_ticks_remaining -= 1;
            if location.takeover_ticks_remaining > 0 {
                continue;
            }

            let Some(attacker_id) = location.takeover_attacker else {
                continue;
            };
            let Some(defender_id) = location.controller else {
                continue;
            };

            location.territory = TerritoryState::Owned;
            location.controller = Some(attacker_id);
            location.relay_status = RelayStatus::Connected;
            location.contesting_players.clear();
            location.takeover_attacker = None;
            location.infrastructure_projects.clear();
            location.pacification_ticks_remaining = pacification_duration_ticks();

            for infrastructure in &mut location.infrastructure {
                if infrastructure.condition != InfrastructureCondition::Offline {
                    infrastructure.condition = InfrastructureCondition::Degraded;
                    infrastructure.wear = self.config.balance.wear.degraded;
                }
            }

            captures.push((location.location_id, attacker_id, defender_id));
        }

        if captures.is_empty() {
            return Vec::new();
        }

        self.state.recompute_economy(&self.config.balance);

        let mut events = Vec::new();
        for (location_id, attacker_id, defender_id) in captures {
            events.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: None,
                kind: EventKind::LocationCaptured {
                    location_id,
                    attacker_id,
                    defender_id,
                    pacification_ticks: pacification_duration_ticks(),
                },
            });
        }

        for kind in self.economy_updated_events() {
            events.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: None,
                kind,
            });
        }

        if let Some(winner) = self.military_conquest_winner() {
            self.state.victory = crate::VictoryState::Won { winner };
            events.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: Some(winner),
                kind: EventKind::VictoryDeclared {
                    winner,
                    reason: "military_conquest".to_owned(),
                },
            });
        }

        events
    }

    fn advance_pacification(&mut self) -> Vec<EventRecord> {
        let mut completed = Vec::new();
        for location in &mut self.state.locations {
            if location.pacification_ticks_remaining == 0 {
                continue;
            }

            location.pacification_ticks_remaining -= 1;
            if location.pacification_ticks_remaining == 0
                && let Some(player_id) = location.controller
            {
                completed.push((location.location_id, player_id));
            }
        }

        if completed.is_empty() {
            return Vec::new();
        }

        self.state.recompute_economy(&self.config.balance);

        let mut events = Vec::new();
        for (location_id, player_id) in completed {
            events.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: Some(player_id),
                kind: EventKind::PacificationCompleted {
                    location_id,
                    player_id,
                },
            });
        }

        for kind in self.economy_updated_events() {
            events.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: None,
                kind,
            });
        }

        events
    }

    fn military_conquest_winner(&self) -> Option<PlayerId> {
        if self.is_solo_match() {
            return None;
        }
        let surviving_players: Vec<PlayerId> = self
            .state
            .players
            .iter()
            .filter(|player| {
                self.state.locations.iter().any(|location| {
                    location.controller == Some(player.player_id)
                        && location.territory == TerritoryState::Owned
                })
            })
            .map(|player| player.player_id)
            .collect();

        match surviving_players.as_slice() {
            [winner] => Some(*winner),
            _ => None,
        }
    }

    pub(crate) fn player_has_research_site(&self, player_id: PlayerId) -> bool {
        self.state.locations.iter().any(|location| {
            (self.config.balance.mind.is_none() || location.economy.connected_to_empire)
                && location.controller == Some(player_id)
                && location.territory == TerritoryState::Owned
                && location.infrastructure.iter().any(|infrastructure| {
                    infrastructure.kind == InfrastructureKind::CommandNexus
                        && infrastructure.condition != InfrastructureCondition::Offline
                })
                && !location.friction.outage(&InfrastructureKind::Datacenter)
                && location.infrastructure.iter().any(|infrastructure| {
                    infrastructure.kind == InfrastructureKind::Datacenter
                        && infrastructure.condition != InfrastructureCondition::Offline
                })
        })
    }

    fn assault_strength(&self, player_id: PlayerId, origin: &LocationState) -> u32 {
        let warfare_level = self
            .player_state(player_id)
            .map(|player| player.research.warfare_level)
            .unwrap_or(0);

        operational_infrastructure_count(origin, InfrastructureKind::MilitaryWorks)
            .saturating_mul(4)
            .saturating_add(
                operational_infrastructure_count(origin, InfrastructureKind::ShipyardRing)
                    .saturating_mul(5),
            )
            .saturating_add(u32::from(warfare_level).saturating_mul(2))
    }

    fn defense_strength(&self, player_id: PlayerId, location: &LocationState) -> u32 {
        let resilience_level = self
            .player_state(player_id)
            .map(|player| player.research.resilience_level)
            .unwrap_or(0);

        operational_infrastructure_count(location, InfrastructureKind::CommandNexus)
            .saturating_mul(2)
            .saturating_add(operational_infrastructure_count(
                location,
                InfrastructureKind::MilitaryWorks,
            ))
            .saturating_add(
                operational_infrastructure_count(location, InfrastructureKind::GroundDefenseSite)
                    .saturating_mul(4),
            )
            .saturating_add(u32::from(resilience_level).saturating_mul(2))
    }

    fn strategic_strike_strength(&self, player_id: PlayerId, origin: &LocationState) -> u32 {
        let warfare_level = self
            .player_state(player_id)
            .map(|player| player.research.warfare_level)
            .unwrap_or(0);

        operational_infrastructure_count(origin, InfrastructureKind::ShipyardRing)
            .saturating_mul(5)
            .saturating_add(
                operational_infrastructure_count(origin, InfrastructureKind::MilitaryWorks)
                    .saturating_mul(3),
            )
            .saturating_add(u32::from(warfare_level).saturating_mul(2))
    }

    fn strategic_strike_defense_strength(
        &self,
        player_id: PlayerId,
        location: &LocationState,
    ) -> u32 {
        let resilience_level = self
            .player_state(player_id)
            .map(|player| player.research.resilience_level)
            .unwrap_or(0);

        operational_infrastructure_count(location, InfrastructureKind::GroundDefenseSite)
            .saturating_mul(4)
            .saturating_add(u32::from(resilience_level).saturating_mul(2))
    }

    fn pay_strategic_strike_cost(
        &mut self,
        player_id: PlayerId,
        origin_location_id: u32,
    ) -> Result<(), ValidationError> {
        let connected_to_empire = self
            .controlled_location_state(player_id, origin_location_id)?
            .economy
            .connected_to_empire;
        let warfare_level = self.player_state(player_id)?.research.warfare_level;
        let cost = strategic_strike_cost(warfare_level);

        if connected_to_empire {
            let available = self
                .state
                .players
                .iter()
                .find(|player| player.player_id == player_id)
                .ok_or(ValidationError {
                    code: "unknown_player".to_owned(),
                    message: "command references a player that does not exist in the session"
                        .to_owned(),
                })?
                .economy
                .connected_stockpiles
                .clone();
            if !available.can_cover(&cost) {
                return Err(ValidationError::new(
                    "insufficient_materials",
                    "connected stockpiles cannot cover the requested strategic strike",
                ));
            }

            self.spend_connected_stockpiles(player_id, origin_location_id, &cost)
        } else {
            let origin = self.controlled_location_state_mut(player_id, origin_location_id)?;
            if !origin.stockpiles.can_cover(&cost) {
                return Err(ValidationError {
                    code: "insufficient_materials".to_owned(),
                    message: "local stockpiles cannot cover the requested strategic strike"
                        .to_owned(),
                });
            }

            let mut remaining_cost = cost;
            origin.stockpiles.spend_partial(&mut remaining_cost);
            Ok(())
        }
    }

    fn event_visible_to_player(
        &self,
        player_id: PlayerId,
        index: usize,
        event: &EventRecord,
    ) -> bool {
        if self.config.balance.skirmish.is_some() && self.state.players.len() > 2 {
            return event.player_id == Some(player_id)
                || matches!(
                    event.kind,
                    EventKind::SessionCreated { .. } | EventKind::TickAdvanced { .. }
                )
                || self
                    .seat_events
                    .witnessed
                    .get(&player_id)
                    .is_some_and(|v| v.binary_search(&index).is_ok());
        }
        if self.config.balance.skirmish.is_some()
            && matches!(event.kind, EventKind::LocationClaimed { .. })
        {
            return event.player_id == Some(player_id);
        }
        match &event.kind {
            EventKind::War {
                strike: Some(_), ..
            } => true,
            EventKind::War {
                action: crate::war::WarEvent::StrikeLaunched,
                ..
            } => true,
            EventKind::War { other, .. } => {
                event.player_id == Some(player_id) || *other == Some(player_id)
            }
            EventKind::CraftSighted { .. } => event.player_id == Some(player_id),
            EventKind::RelayCut { .. }
            | EventKind::RelayRestored { .. }
            | EventKind::RaidRepelled { .. } => true,
            EventKind::AgentDeployed { .. }
            | EventKind::AgentRetired { .. }
            | EventKind::AgentSuspended { .. }
            | EventKind::AgentResumed { .. }
            | EventKind::AgentActed { .. }
            | EventKind::ResearchPaused
            | EventKind::ResearchResumed
            | EventKind::ResearchCancelled
            | EventKind::TrainingCancelled
            | EventKind::TrainingRelayLocated { .. }
            | EventKind::RivalIncoming { .. }
            | EventKind::RivalSighted { .. }
            | EventKind::RivalClaimed { .. } => event.player_id == Some(player_id),
            EventKind::SessionCreated { .. } | EventKind::TickAdvanced { .. } => true,
            EventKind::CommandAccepted { .. }
            | EventKind::CommandApplied { .. }
            | EventKind::CommandRejected { .. }
            | EventKind::ThroughputBudgetSet { .. }
            | EventKind::EconomyUpdated { .. }
            | EventKind::AgentAssigned { .. }
            | EventKind::InfraRecycled { .. }
            | EventKind::RecycleStarted { .. }
            | EventKind::MiningChanged { .. }
            | EventKind::InfrastructureRepairQueued { .. }
            | EventKind::InfrastructureDevelopmentQueued { .. }
            | EventKind::TransitDispatched { .. }
            | EventKind::TransitArrived { .. }
            | EventKind::LocationSurveyed { .. }
            | EventKind::TrainingStalled
            | EventKind::TrainingResumed
            | EventKind::ClaimFailed { .. }
            | EventKind::TrainingRunStarted { .. }
            | EventKind::TrainingRunCompleted { .. }
            | EventKind::ResearchProjectStarted { .. }
            | EventKind::ResearchProjectCompleted { .. } => event.player_id == Some(player_id),
            EventKind::LocationRegistered { .. } => event.player_id == Some(player_id),
            EventKind::RelayStatusChanged { location_id, .. }
            | EventKind::HostileRemnantCleared { location_id }
            | EventKind::LocationClaimed { location_id, .. }
            | EventKind::LocationContested { location_id, .. }
            | EventKind::PacificationCompleted { location_id, .. } => {
                self.location_is_observed_by_player(player_id, *location_id)
            }
            EventKind::InfrastructureConditionChanged {
                location_id, kind, ..
            }
            | EventKind::InfrastructureRepairCompleted { location_id, kind }
            | EventKind::InfrastructureDevelopmentCompleted {
                location_id, kind, ..
            } => {
                self.location_is_controlled_by_player(player_id, *location_id)
                    || (self.location_is_currently_contested(*location_id)
                        && self.location_is_observed_by_player(player_id, *location_id)
                        && is_major_visibility_infrastructure(kind))
            }
            EventKind::LocationCaptured {
                location_id,
                attacker_id,
                defender_id,
                ..
            } => {
                *attacker_id == player_id
                    || *defender_id == player_id
                    || self.location_is_observed_by_player(player_id, *location_id)
            }
            EventKind::StrategicStrikeIntercepted {
                location_id,
                attacker_id,
                defender_id,
            }
            | EventKind::AssaultRepelled {
                location_id,
                attacker_id,
                defender_id,
            }
            | EventKind::LocationDestroyed {
                location_id,
                attacker_id,
                defender_id,
            } => {
                *attacker_id == player_id
                    || *defender_id == player_id
                    || self.location_is_observed_by_player(player_id, *location_id)
            }
            EventKind::AscensionStarted { .. }
            | EventKind::AscensionResumed { .. }
            | EventKind::AscensionInterrupted { .. }
            | EventKind::CommandCollapseStarted { .. }
            | EventKind::CommandCollapseRecovered { .. }
            | EventKind::PlayerDefeated { .. } => true,
            EventKind::VictoryDeclared { .. } => true,
        }
    }

    fn location_is_observed_by_player(&self, player_id: PlayerId, location_id: u32) -> bool {
        self.player_state(player_id)
            .map(|player| {
                player
                    .visibility
                    .observed_location_ids
                    .contains(&location_id)
                    || self.state.locations.iter().any(|location| {
                        location.location_id == location_id
                            && ((location.controller == Some(player_id)
                                && matches!(
                                    location.territory,
                                    TerritoryState::Owned | TerritoryState::Contested
                                ))
                                || location.contesting_players.contains(&player_id))
                    })
            })
            .unwrap_or(false)
    }

    fn location_is_controlled_by_player(&self, player_id: PlayerId, location_id: u32) -> bool {
        self.state.locations.iter().any(|location| {
            location.location_id == location_id
                && location.controller == Some(player_id)
                && matches!(
                    location.territory,
                    TerritoryState::Owned | TerritoryState::Contested
                )
        })
    }

    fn location_is_currently_contested(&self, location_id: u32) -> bool {
        self.state.locations.iter().any(|location| {
            location.location_id == location_id && location.territory == TerritoryState::Contested
        })
    }

    fn controlled_location_state(
        &self,
        player_id: PlayerId,
        location_id: u32,
    ) -> Result<&LocationState, ValidationError> {
        let location = self
            .state
            .locations
            .iter()
            .find(|location| location.location_id == location_id)
            .ok_or(ValidationError {
                code: "unknown_location".to_owned(),
                message: "command references a location that does not exist in the session"
                    .to_owned(),
            })?;

        if location.controller != Some(player_id) || location.territory != TerritoryState::Owned {
            return Err(ValidationError {
                code: "location_not_controlled".to_owned(),
                message: "command requires an owned location controlled by the issuing player"
                    .to_owned(),
            });
        }

        Ok(location)
    }

    fn location_exists(&self, location_id: u32) -> Result<(), ValidationError> {
        if self
            .state
            .locations
            .iter()
            .any(|location| location.location_id == location_id)
        {
            Ok(())
        } else {
            Err(ValidationError {
                code: "unknown_location".to_owned(),
                message: "command references a location that does not exist in the session"
                    .to_owned(),
            })
        }
    }

    fn travel_time_between(
        &self,
        origin_location_id: u32,
        destination_location_id: u32,
    ) -> Result<u32, ValidationError> {
        self.state
            .connections
            .iter()
            .find(|connection| {
                (connection.from_location_id == origin_location_id
                    && connection.to_location_id == destination_location_id)
                    || (connection.from_location_id == destination_location_id
                        && connection.to_location_id == origin_location_id)
            })
            .map(|connection| connection.travel_time_ticks)
            .ok_or(ValidationError {
                code: "no_route".to_owned(),
                message: "no direct route exists between the requested origin and destination"
                    .to_owned(),
            })
    }

    fn network_travel_time_between(
        &self,
        origin_location_id: u32,
        destination_location_id: u32,
    ) -> Result<u32, ValidationError> {
        let mut best_times = BTreeMap::from([(origin_location_id, 0_u32)]);
        let mut frontier = BinaryHeap::from([(Reverse(0_u32), origin_location_id)]);

        while let Some((Reverse(travel_time), location_id)) = frontier.pop() {
            if location_id == destination_location_id {
                return Ok(travel_time);
            }

            let Some(best_known) = best_times.get(&location_id) else {
                continue;
            };
            if travel_time > *best_known {
                continue;
            }

            for connection in &self.state.connections {
                let next_location_id = if connection.from_location_id == location_id {
                    connection.to_location_id
                } else if connection.to_location_id == location_id {
                    connection.from_location_id
                } else {
                    continue;
                };

                let next_travel_time = travel_time.saturating_add(connection.travel_time_ticks);
                let is_improved = match best_times.get(&next_location_id) {
                    Some(best) => next_travel_time < *best,
                    None => true,
                };
                if is_improved {
                    best_times.insert(next_location_id, next_travel_time);
                    frontier.push((Reverse(next_travel_time), next_location_id));
                }
            }
        }

        Err(ValidationError {
            code: "no_route".to_owned(),
            message: "no route exists between the requested origin and destination".to_owned(),
        })
    }

    pub(crate) fn flight_owner(&self, id: PlayerId, origin: &LocationState) -> Option<PlayerId> {
        (self.config.balance.friction.is_none()
            || origin.controller != Some(id)
            || origin.economy.connected_to_empire)
            .then_some(id)
    }
    pub(crate) fn flight_ticks(
        &self,
        owner: Option<PlayerId>,
        distance: u32,
        kind: &TransitKind,
    ) -> u32 {
        if *kind == TransitKind::Survey {
            let convoy = self.flight_ticks(owner, distance, &TransitKind::Claim);
            return self.config.balance.travel.probe_ticks(convoy);
        }
        let ticks = self.config.balance.travel_ticks(distance, kind);
        let Some(p) = owner.and_then(|id| self.player_state(id).ok()) else {
            return ticks;
        };
        let m = self.config.balance.mind.as_ref();
        let reduction = p.tech(m, crate::mind::Track::PropulsionAndLogistics)
            + p.agent_bonus(m, crate::mind::AgentKind::LogisticsCoordinator);
        crate::balance::percent(ticks, 100u32.saturating_sub(reduction)).max(1)
    }
    pub(crate) fn travel_time_for_transit(
        &self,
        origin_location_id: u32,
        destination_location_id: u32,
        kind: &TransitKind,
    ) -> Result<u32, ValidationError> {
        let origin = self.location_state(origin_location_id)?;
        if origin.orbit.is_some()
            && self
                .location_state(destination_location_id)?
                .orbit
                .is_some()
        {
            let position = |id| {
                self.position_at(id, self.current_tick().0).ok_or_else(|| {
                    ValidationError::new("invalid_orbit", "Cannot calculate this orbit")
                })
            };
            let distance = crate::orbit::distance(
                position(origin_location_id)?,
                position(destination_location_id)?,
            );
            return Ok(self.flight_ticks(
                origin
                    .controller
                    .and_then(|id| self.flight_owner(id, origin)),
                distance,
                kind,
            ));
        }
        match kind {
            TransitKind::Survey => self
                .network_travel_time_between(origin_location_id, destination_location_id)
                .map(|ticks| self.config.balance.travel.probe_ticks(ticks)),
            TransitKind::Pacification
            | TransitKind::Claim
            | TransitKind::Assault
            | TransitKind::Raid
            | TransitKind::Fleet
            | TransitKind::StrategicStrike => {
                self.travel_time_between(origin_location_id, destination_location_id)
            }
        }
    }

    fn controlled_location_state_mut(
        &mut self,
        player_id: PlayerId,
        location_id: u32,
    ) -> Result<&mut LocationState, ValidationError> {
        let location = self.location_state_mut(location_id)?;
        if location.controller != Some(player_id) || location.territory != TerritoryState::Owned {
            return Err(ValidationError {
                code: "location_not_controlled".to_owned(),
                message: "command requires an owned location controlled by the issuing player"
                    .to_owned(),
            });
        }

        Ok(location)
    }

    fn pay_project_cost(
        &mut self,
        player_id: PlayerId,
        location_id: u32,
        connected: bool,
        cost: &ResourceStockpiles,
        activity: &str,
    ) -> Result<(), ValidationError> {
        let available = if connected {
            &self.player_state(player_id)?.economy.connected_stockpiles
        } else {
            &self.location_state(location_id)?.stockpiles
        };
        if let Some(error) = available.shortfall(cost) {
            if self.config.balance.spatial {
                return Err(error);
            }
            let source = if connected { "connected" } else { "local" };
            return Err(ValidationError::new(
                "insufficient_materials",
                format!("{source} stockpiles cannot cover the requested {activity}"),
            ));
        }
        if connected {
            self.spend_connected_stockpiles(player_id, location_id, cost)
        } else {
            self.location_state_mut(location_id)?
                .stockpiles
                .spend_partial(&mut cost.clone());
            Ok(())
        }
    }

    fn spend_connected_stockpiles(
        &mut self,
        player_id: PlayerId,
        location_id: u32,
        cost: &ResourceStockpiles,
    ) -> Result<(), ValidationError> {
        let target_index = self
            .state
            .locations
            .iter()
            .position(|location| location.location_id == location_id)
            .ok_or(ValidationError {
                code: "unknown_location".to_owned(),
                message: "command references a location that does not exist in the session"
                    .to_owned(),
            })?;

        let mut candidate_indices = Vec::new();
        if self.state.locations[target_index]
            .economy
            .connected_to_empire
        {
            candidate_indices.push(target_index);
        }
        candidate_indices.extend(
            self.state
                .locations
                .iter()
                .enumerate()
                .filter(|(index, location)| {
                    *index != target_index
                        && location.controller == Some(player_id)
                        && location.territory == TerritoryState::Owned
                        && location.economy.connected_to_empire
                })
                .map(|(index, _)| index),
        );

        let mut remaining_cost = cost.clone();
        if self.config.balance.friction.is_some() {
            self.player_state_mut(player_id)?
                .treasury
                .spend_partial(&mut remaining_cost);
            if remaining_cost.is_zero() {
                return Ok(());
            }
        }
        for index in candidate_indices {
            self.state.locations[index]
                .stockpiles
                .spend_partial(&mut remaining_cost);
            if remaining_cost.is_zero() {
                return Ok(());
            }
        }

        Err(ValidationError {
            code: "insufficient_materials".to_owned(),
            message: "connected stockpiles cannot cover the requested project".to_owned(),
        })
    }

    fn location_state_mut(
        &mut self,
        location_id: u32,
    ) -> Result<&mut LocationState, ValidationError> {
        self.state
            .locations
            .iter_mut()
            .find(|location| location.location_id == location_id)
            .ok_or(ValidationError {
                code: "unknown_location".to_owned(),
                message: "command references a location that does not exist in the session"
                    .to_owned(),
            })
    }

    fn economy_updated_events(&self) -> Vec<EventKind> {
        self.state
            .players
            .iter()
            .map(|player| EventKind::EconomyUpdated {
                player_id: player.player_id,
                total_connected_energy: player.economy.total_connected_energy,
                total_connected_datacenter_capacity: player
                    .economy
                    .total_connected_datacenter_capacity,
                usable_throughput: player.economy.usable_throughput,
            })
            .collect()
    }
}

fn stable_hash(bytes: &[u8]) -> u64 {
    const OFFSET_BASIS: u64 = 0xcbf29ce484222325;
    const PRIME: u64 = 0x100000001b3;

    let mut hash = OFFSET_BASIS;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(PRIME);
    }

    hash
}

fn project_location_for_player(
    location: &LocationState,
    player_id: PlayerId,
    visibility: &crate::VisibilityState,
) -> LocationView {
    let is_owned =
        location.controller == Some(player_id) && location.territory == TerritoryState::Owned;
    let is_observed = visibility
        .observed_location_ids
        .contains(&location.location_id);
    let is_surveyed = visibility
        .surveyed_location_ids
        .contains(&location.location_id);

    if is_owned {
        return LocationView {
            location_id: location.location_id,
            name: location.name.clone(),
            visibility: LocationVisibility::Owned,
            territory: location.territory.clone(),
            controller: location.controller,
            contesting_players: Some(location.contesting_players.clone()),
            pacification_ticks_remaining: Some(location.pacification_ticks_remaining),
            kind: Some(location.kind.clone()),
            resource_richness: Some(location.resource_richness.clone()),
            energy_potential: Some(location.energy_potential.clone()),
            build_capacity: Some(location.build_capacity.clone()),
            relay_status: Some(location.relay_status.clone()),
            orbital_slots: Some(location.orbital_slots),
            has_environmental_hazard: Some(location.has_environmental_hazard),
            infrastructure: Some(grouped_infrastructure_families(&location.infrastructure)),
            infrastructure_projects: Some(project_infrastructure_projects(location)),
            economy: Some(location.economy.clone()),
            stockpiles: Some(location.stockpiles.clone()),
            hostile_remnant_present: Some(location.hostile_remnant.is_some()),
        };
    }

    if is_observed {
        let restricted_contested_view = location.territory == TerritoryState::Contested
            && location.controller != Some(player_id);
        return LocationView {
            location_id: location.location_id,
            name: location.name.clone(),
            visibility: LocationVisibility::Observed,
            territory: location.territory.clone(),
            controller: location.controller,
            contesting_players: Some(location.contesting_players.clone()),
            pacification_ticks_remaining: if restricted_contested_view {
                None
            } else {
                Some(location.pacification_ticks_remaining)
            },
            kind: Some(location.kind.clone()),
            resource_richness: Some(location.resource_richness.clone()),
            energy_potential: Some(location.energy_potential.clone()),
            build_capacity: Some(location.build_capacity.clone()),
            relay_status: Some(location.relay_status.clone()),
            orbital_slots: Some(location.orbital_slots),
            has_environmental_hazard: Some(location.has_environmental_hazard),
            infrastructure: Some(if restricted_contested_view {
                sanitize_contested_infrastructure(&location.infrastructure)
            } else {
                grouped_infrastructure_families(&location.infrastructure)
            }),
            infrastructure_projects: if restricted_contested_view {
                None
            } else {
                Some(project_infrastructure_projects(location))
            },
            economy: if restricted_contested_view {
                None
            } else {
                Some(location.economy.clone())
            },
            stockpiles: None,
            hostile_remnant_present: Some(location.hostile_remnant.is_some()),
        };
    }

    if is_surveyed {
        return LocationView {
            location_id: location.location_id,
            name: location.name.clone(),
            visibility: LocationVisibility::Surveyed,
            territory: if location.territory == TerritoryState::Neutral {
                TerritoryState::Neutral
            } else {
                TerritoryState::Obscured
            },
            controller: None,
            contesting_players: None,
            pacification_ticks_remaining: None,
            kind: Some(location.kind.clone()),
            resource_richness: Some(location.resource_richness.clone()),
            energy_potential: Some(location.energy_potential.clone()),
            build_capacity: Some(location.build_capacity.clone()),
            relay_status: None,
            orbital_slots: Some(location.orbital_slots),
            has_environmental_hazard: Some(location.has_environmental_hazard),
            infrastructure: None,
            infrastructure_projects: None,
            economy: None,
            stockpiles: None,
            hostile_remnant_present: Some(location.hostile_remnant.is_some()),
        };
    }

    LocationView {
        location_id: location.location_id,
        name: location.name.clone(),
        visibility: LocationVisibility::Obscured,
        territory: TerritoryState::Obscured,
        controller: None,
        contesting_players: None,
        pacification_ticks_remaining: None,
        kind: None,
        resource_richness: None,
        energy_potential: None,
        build_capacity: None,
        relay_status: None,
        orbital_slots: None,
        has_environmental_hazard: None,
        infrastructure: None,
        infrastructure_projects: None,
        economy: None,
        stockpiles: None,
        hostile_remnant_present: None,
    }
}

fn project_infrastructure_projects(location: &LocationState) -> Vec<InfrastructureProjectView> {
    infrastructure_family_kinds()
        .iter()
        .filter_map(|kind| {
            location
                .infrastructure_projects
                .iter()
                .find(|project| project.kind.infrastructure_kind() == kind)
                .map(|project| InfrastructureProjectView {
                    kind: kind.clone(),
                    project_kind: project.kind.view_kind(),
                    remaining_ticks: project.remaining_ticks,
                    total_ticks: project.total_ticks,
                    target_level: match project.kind {
                        InfrastructureProjectKind::Recycle { .. } => 0,
                        InfrastructureProjectKind::Repair { .. } => {
                            infrastructure_family_level(&location.infrastructure, kind.clone())
                        }
                        InfrastructureProjectKind::Development { .. } => {
                            infrastructure_family_level(&location.infrastructure, kind.clone())
                                .saturating_add(1)
                                .min(MAX_INFRASTRUCTURE_LEVEL)
                        }
                    },
                })
        })
        .collect()
}

fn project_routes_for_player(
    connections: &[LocationConnection],
    locations: &[LocationView],
) -> Vec<LocationConnection> {
    let known_location_ids: BTreeSet<u32> = locations
        .iter()
        .filter(|location| location.visibility != LocationVisibility::Obscured)
        .map(|location| location.location_id)
        .collect();

    connections
        .iter()
        .filter(|connection| {
            known_location_ids.contains(&connection.from_location_id)
                || known_location_ids.contains(&connection.to_location_id)
        })
        .cloned()
        .collect()
}

fn project_transit_for_player(transit: &TransitState) -> TransitView {
    TransitView {
        transit_id: transit.transit_id,
        origin_id: transit.origin_id,
        destination_id: transit.destination_id,
        eta_tick: transit.eta_tick,
        kind: transit.kind.clone(),
    }
}

fn sanitize_contested_infrastructure(
    infrastructure: &[crate::InfrastructureState],
) -> Vec<crate::InfrastructureFamilyView> {
    grouped_infrastructure_families(infrastructure)
        .into_iter()
        .filter(|family| is_major_visibility_infrastructure(&family.kind))
        .collect()
}

const fn is_major_visibility_infrastructure(kind: &InfrastructureKind) -> bool {
    matches!(
        kind,
        InfrastructureKind::CommandNexus
            | InfrastructureKind::EnergyProducer
            | InfrastructureKind::Datacenter
            | InfrastructureKind::RelayUplink
            | InfrastructureKind::ShipyardRing
            | InfrastructureKind::MilitaryWorks
            | InfrastructureKind::GroundDefenseSite
    )
}

fn ensure_colony_infrastructure(location: &mut LocationState, wear: &crate::WearConfig) {
    for kind in [
        InfrastructureKind::CommandNexus,
        InfrastructureKind::MiningSite,
        InfrastructureKind::RelayUplink,
    ] {
        if location
            .infrastructure
            .iter()
            .all(|infrastructure| infrastructure.kind != kind)
        {
            if kind == InfrastructureKind::MiningSite && location.homeworld_of.is_some() {
                location.mining_focus = Some(location.best_material());
            }
            location.infrastructure.push(crate::InfrastructureState {
                kind,
                tier: 1,
                condition: InfrastructureCondition::Operational,
                wear: 0,
            });
        }
    }

    crate::state::normalize_location_infrastructure(location, wear);
}

fn takeover_duration_ticks(
    attacker_id: PlayerId,
    defender_id: PlayerId,
    attack_strength: u32,
    defense_strength: u32,
    state: &GameState,
) -> u32 {
    let attack_margin = attack_strength.saturating_sub(defense_strength);
    let attacker_warfare =
        player_research_level_in_state(state, attacker_id, ResearchBranch::Warfare);
    let defender_resilience =
        player_research_level_in_state(state, defender_id, ResearchBranch::Resilience);
    let duration = 8_i32 + i32::from(defender_resilience)
        - i32::from(attacker_warfare)
        - i32::try_from(attack_margin / 2).unwrap_or(i32::MAX);

    duration.clamp(4, 12) as u32
}

const fn pacification_duration_ticks() -> u32 {
    12
}

const fn collapse_countdown_ticks(resilience_level: u8) -> u64 {
    8 + (resilience_level as u64) * 2
}

fn player_research_level_in_state(
    state: &GameState,
    player_id: PlayerId,
    branch: ResearchBranch,
) -> u8 {
    state
        .players
        .iter()
        .find(|player| player.player_id == player_id)
        .map(|player| player.research.level_for(branch))
        .unwrap_or(0)
}

fn operational_infrastructure_count(location: &LocationState, kind: InfrastructureKind) -> u32 {
    location
        .infrastructure
        .iter()
        .filter(|infrastructure| {
            infrastructure.kind == kind
                && infrastructure.condition != InfrastructureCondition::Offline
        })
        .count() as u32
}
