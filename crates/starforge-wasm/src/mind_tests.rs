//! The same native dispatcher and state transitions used by the import-free module.
use super::*;
use starforge_core::{
    CommandKind, InfrastructureCondition as Condition, InfrastructureKind as Kind,
    InfrastructureState as Building, RelayStatus, ResourceStockpiles as Stock, TerritoryState,
    frame::{Command, Frame, Owner, QueuedOrder},
    mind::{AgentKind as Agent, Track},
};

fn build(kind: Kind, tier: u8) -> Building {
    Building {
        kind,
        tier,
        wear: 0,
        condition: Condition::Operational,
    }
}

// Two connected compute worlds. The distant colony can sustain the entire empire by itself.
fn fixture(tier: u8) -> GameSession {
    let mut snap = new_game(42, MatchMode::Full).unwrap().snapshot();
    let balance = &mut snap.config.balance;
    balance.skirmish.as_mut().unwrap().bot_players.clear();
    balance.skirmish.as_mut().unwrap().strategic_datacenter = 0;
    for (target, r) in &mut balance.training_tiers {
        r.required_throughput = if *target == 5 { 110 } else { 90 };
        r.required_ticks = 100;
        r.minimum_worlds = 1;
    }
    snap.state.players[0].model_tier = tier;
    snap.state.locations[0].military.forces = starforge_core::war::Forces {
        ships: 2,
        troops: 0,
    };
    for index in [0, 3] {
        let b = &mut snap.state.locations[index];
        b.controller = Some(PLAYER);
        b.territory = TerritoryState::Owned;
        b.relay_status = RelayStatus::Connected;
        b.kind = starforge_core::LocationKind::HabitablePlanet;
        b.has_environmental_hazard = false;
        b.build_capacity = starforge_core::BuildCapacity::Expansive;
        b.energy_potential = starforge_core::EnergyPotential::High;
        b.infrastructure = vec![
            build(Kind::MiningSite, 1),
            build(Kind::Datacenter, 4),
            build(Kind::EnergyProducer, 4),
            build(Kind::MilitaryWorks, 3),
        ];
        b.stockpiles = Stock {
            common_materials: 20000,
            volatiles: 20000,
            rare_materials: 20000,
        };
        snap.state.players[0]
            .visibility
            .mark_surveyed(b.location_id);
    }
    GameSession::from_snapshot(snap)
}
fn issue(s: &mut GameSession, c: Command) {
    s.issue_frame_command(PLAYER, c).unwrap();
}
fn frame(s: &GameSession) -> Frame {
    let f = s.frame(PLAYER, 0).unwrap();
    let c = &f.compute;
    assert_eq!(
        c.throughput,
        c.upkeep + c.training + c.agents + c.research + c.free
    );
    f
}
fn relay(s: &mut GameSession, id: u32, status: RelayStatus) {
    s.issue_command_now(
        PLAYER,
        CommandKind::SetRelayStatus {
            location_id: id,
            relay_status: status,
        },
    )
    .unwrap();
}
fn keys(value: &Value, expected: &str) {
    let mut actual: Vec<_> = value
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    actual.sort();
    let mut names: Vec<_> = expected.split_whitespace().collect();
    names.sort();
    assert_eq!(actual, names);
}
fn wire(sim: &mut Simulator, c: Value) -> Value {
    let result = sim.dispatch(&serde_json::to_vec(&c).unwrap());
    assert_eq!(result["ok"], true, "{result}");
    result
}

#[test]
fn waiting_upgrades_use_local_stores_and_do_not_follow_a_captured_world() {
    let mut snap = fixture(2).snapshot();
    let colony = &mut snap.state.locations[3];
    let body = colony.location_id;
    colony.relay_status = RelayStatus::Disconnected;
    colony.stockpiles = Stock::default();
    let mut game = GameSession::from_snapshot(snap);
    let order = QueuedOrder::Upgrade {
        body,
        infra: Kind::MiningSite,
        level: 2,
    };
    let queue = Command::Queue {
        order: order.clone(),
    };
    let before = frame(&game);
    assert!(game.preview(PLAYER, queue.clone()).unwrap().enabled);
    assert_eq!(frame(&game), before);
    issue(&mut game, queue);
    game.advance_tick();
    assert_eq!(frame(&game).queue, std::slice::from_ref(&order));
    assert!(game.frame(PlayerId(2), 0).unwrap().queue.is_empty());
    assert!(
        game.issue_frame_command(PlayerId(2), Command::CancelQueued { order })
            .is_err()
    );
    let mut lost = game.snapshot();
    lost.state.locations[3].controller = Some(PlayerId(2));
    let mut lost = GameSession::from_snapshot(lost);
    lost.advance_tick();
    assert!(frame(&lost).queue.is_empty());
    assert!(lost.state().locations[3].infrastructure_projects.is_empty());

    relay(&mut game, body, RelayStatus::Connected);
    game.advance_tick();
    assert!(frame(&game).queue.is_empty());
    assert_eq!(game.state().locations[3].infrastructure_projects.len(), 1);
}

#[test]
fn replay_reproduces_automatic_starts_without_recording_retries() {
    let initial = new_game_with_rivals(42, MatchMode::Full, &[]).unwrap();
    let mut config = initial.config().clone();
    config.balance.home_stockpiles = Some(Stock {
        common_materials: 0,
        volatiles: 100,
        rare_materials: 100,
    });
    let mut game = GameSession::new(initial.session_id(), config, initial.scenario().clone());
    let order = QueuedOrder::Research {
        track: Track::Economy,
        technology: "economy_1".into(),
    };
    issue(&mut game, Command::Queue { order });
    for _ in 0..100 {
        if game.state().players[0].queue.is_empty() {
            break;
        }
        game.advance_tick();
    }
    assert_eq!(frame(&game).research.unwrap().projects[0].progress_ticks, 0);
    assert_eq!(game.replay_log().accepted_commands.len(), 1);
    assert!(
        !game
            .event_log()
            .iter()
            .any(|e| matches!(e.kind, starforge_core::EventKind::CommandRejected { .. }))
    );
    game.issue_command_now(PLAYER, CommandKind::NoOp).unwrap();
    let replay = GameSession::replay_from_log(
        game.session_id(),
        game.config().clone(),
        game.scenario().clone(),
        game.replay_log().clone(),
    )
    .unwrap();
    assert_eq!(game.state_hash(), replay.state_hash());
    assert_eq!(game.event_log(), replay.event_log());
}

#[test]
fn dispatcher_catalogs_costs_cancels_and_private_activity() {
    for mode in ["skirmish", "full", "opening"] {
        let mut sim = Simulator::default();
        wire(&mut sim, json!({"op":"new_game","seed":42,"mode":mode}));
        let f = &wire(&mut sim, json!({"op":"frame","events_from":0}))["frame"];
        keys(
            f,
            "you players exchange incidents path agents research tick seed model stockpiles income compute training training_option bodies transits events next_event_index opening match rival",
        );
        keys(&f["model"], "tier tier_name benefits next_benefits");
        keys(
            &f["compute"],
            "energy capacity throughput limiter upkeep training agents research free",
        );
        keys(
            &f["training_option"],
            "kind site cost target_tier target_name required_throughput available_throughput required_ticks required_worlds owned_worlds enabled blockers",
        );
        if mode == "opening" {
            assert!(f["research"].is_null() && f["agents"] == json!([]));
            assert_eq!(
                f["training_option"]["cost"],
                json!({"common":0,"rare":0,"volatiles":0})
            );
            continue;
        }
        assert_eq!(f["agents"].as_array().unwrap().len(), 6);
        keys(
            &f["agents"][0],
            "deploy_order kind name active suspended throughput effect next_effect deploy",
        );
        keys(&f["agents"][0]["deploy"], "enabled reason");
        keys(&f["research"], "projects active tracks");
        keys(
            &f["research"]["tracks"][0],
            "kind name level min_level max_level effect next choice_levels completed options",
        );
        keys(
            &f["research"]["tracks"][0]["next"],
            "id name level cost ticks throughput effect enabled reason",
        );
        assert!(
            f["research"]["tracks"]
                .as_array()
                .unwrap()
                .iter()
                .all(|t| t["next"]["enabled"] == (t["kind"] == "economy"))
        );
        let count = f["bodies"].as_array().unwrap().len();
        if mode == "full" {
            assert!((14..=16).contains(&count));
        }
    }
    let mut s = fixture(2);
    let rival_before = s.frame(PlayerId(2), 0).unwrap();
    let before = frame(&s);
    let cost = before.training_option.as_ref().unwrap().cost.clone();
    issue(&mut s, Command::StartTraining);
    assert_eq!(
        frame(&s).stockpiles.rare + cost.rare,
        before.stockpiles.rare
    );
    issue(&mut s, Command::CancelTraining);
    assert_eq!(
        frame(&s).stockpiles.common + cost.common,
        before.stockpiles.common
    );
    let before = s.frame(PlayerId(2), 0).unwrap();
    let mut sim = Simulator { session: Some(s) };
    for command in [
        json!({"type":"deploy_agent","agent":"research_director"}),
        json!({"type":"start_research","track":"training"}),
    ] {
        wire(&mut sim, json!({"op":"command","command":command}));
    }
    let f = &wire(&mut sim, json!({"op":"frame","events_from":0}))["frame"];
    keys(
        &f["research"]["active"],
        "track target_level progress_ticks required_ticks throughput paused technology name",
    );
    let stock = f["stockpiles"].clone();
    for command in [
        json!({"type":"cancel_research"}),
        json!({"type":"retire_agent","agent":"research_director"}),
        json!({"type":"start_training"}),
        json!({"type":"cancel_training"}),
    ] {
        wire(&mut sim, json!({"op":"command","command":command}));
    }
    let f = frame(sim.session.as_ref().unwrap());
    assert!(f.research.unwrap().active.is_none());
    assert_eq!(
        u64::from(f.stockpiles.rare + cost.rare),
        stock["rare"].as_u64().unwrap()
    );
    let rival = sim
        .session
        .as_ref()
        .unwrap()
        .frame(PlayerId(2), before.next_event_index)
        .unwrap();
    assert_eq!(rival.events.len(), 1);
    assert_eq!(rival.events[0].kind, "rival_training_started");
    assert_eq!(rival.agents, rival_before.agents);
    assert_eq!(rival.research, rival_before.research);
}

#[test]
fn shed_and_resume_in_priority_order_without_losing_work() {
    let mut s = fixture(2);
    issue(&mut s, Command::StartTraining);
    for agent in [Agent::ScoutDirector, Agent::EconomicOptimizer] {
        issue(&mut s, Command::DeployAgent { agent });
    }
    issue(
        &mut s,
        Command::StartResearch {
            track: Track::Defense,
            technology: None,
        },
    );
    s.advance_ticks(2);
    let before = frame(&s);
    relay(&mut s, 4, RelayStatus::Disconnected);
    let mid = frame(&s);
    assert_eq!(
        (
            mid.compute.training,
            mid.compute.agents,
            mid.compute.research
        ),
        (90, before.compute.agents, 0)
    );
    assert!(mid.research.unwrap().active.unwrap().paused);
    relay(&mut s, 1, RelayStatus::Disconnected);
    let f = frame(&s);
    let events: Vec<_> = f.events[before.events.len()..]
        .iter()
        .filter(|e| e.kind != "world_disconnected")
        .collect();
    assert_eq!(
        events.iter().map(|e| e.kind.as_str()).collect::<Vec<_>>(),
        [
            "research_paused",
            "agent_suspended",
            "agent_suspended",
            "training_stalled"
        ]
    );
    assert!(events[1].text.contains("Economic Optimizer"));
    s.advance_ticks(10);
    let f = frame(&s);
    assert_eq!(f.training.unwrap().progress_ticks, 2);
    assert_eq!(f.research.unwrap().active.unwrap().progress_ticks, 2);
    relay(&mut s, 1, RelayStatus::Connected);
    relay(&mut s, 4, RelayStatus::Connected);
    let f = frame(&s);
    let resumed: Vec<_> = f
        .events
        .iter()
        .filter(|e| e.kind.ends_with("resumed"))
        .collect();
    assert_eq!(
        resumed.iter().map(|e| e.kind.as_str()).collect::<Vec<_>>(),
        [
            "training_resumed",
            "agent_resumed",
            "agent_resumed",
            "research_resumed"
        ]
    );
    assert!(resumed[1].text.contains("Scout Director"));
    s.advance_tick();
    assert_eq!(frame(&s).training.unwrap().progress_ticks, 3);
}

#[test]
fn projects_share_compute_and_cancel_independently() {
    use Track::{Defense, Inference, Training};
    let mut game = fixture(2);
    let tracks = [Defense, Training, Inference];
    for (i, &track) in tracks.iter().enumerate() {
        let start = Command::StartResearch {
            track,
            technology: None,
        };
        assert!(game.preview(PLAYER, start.clone()).unwrap().enabled);
        issue(&mut game, start);
        let f = frame(&game);
        let research = f.research.unwrap();
        assert_eq!(
            research
                .projects
                .iter()
                .map(|p| p.track)
                .collect::<Vec<_>>(),
            tracks[..=i]
        );
        assert_eq!(research.active.as_ref(), research.projects.first());
        assert_eq!(
            f.compute.research,
            research.projects.iter().map(|p| p.throughput).sum::<u32>()
        );
        let active = &research.projects[i];
        let row = research.tracks.iter().find(|t| t.kind == track).unwrap();
        let option = row
            .options
            .iter()
            .find(|o| o.id == active.technology)
            .unwrap();
        assert!(!option.enabled);
        let duplicate = choose(track, &active.technology);
        let err = game.issue_frame_command(PLAYER, duplicate).unwrap_err();
        assert_eq!(err.code, "research_active");
        assert_eq!(option.reason.as_ref(), Some(&err.message));
        assert!(row.next.as_ref().unwrap().enabled);
    }
    game.advance_ticks(4);
    let before = frame(&game);
    let research = before.research.unwrap();
    assert!(research.projects.iter().all(|p| p.progress_ticks == 4));
    let mut game = GameSession::from_snapshot_json(&game.snapshot_json().unwrap()).unwrap();
    assert_eq!(frame(&game).research.as_ref(), Some(&research));
    for track in [None, Some(Track::Military)] {
        let cancel = Command::CancelResearch {
            track,
            technology: None,
        };
        let preview = game.preview(PLAYER, cancel.clone()).unwrap();
        assert!(!preview.enabled);
        let err = game.issue_frame_command(PLAYER, cancel).unwrap_err();
        assert_eq!(preview.reason.as_ref(), Some(&err.message));
        if track.is_none() {
            assert_eq!(err.code, "research_track_required");
        }
        assert_eq!(frame(&game).research.as_ref(), Some(&research));
    }
    issue(
        &mut game,
        Command::CancelResearch {
            track: Some(Training),
            technology: None,
        },
    );
    let current = frame(&game);
    let r = current.research.unwrap();
    assert_eq!(
        r.projects,
        [research.projects[0].clone(), research.projects[2].clone()]
    );
    assert_eq!(r.active.as_ref(), r.projects.first());
    assert_eq!(
        current.compute.free,
        before.compute.free + research.projects[1].throughput
    );
    assert_eq!(current.stockpiles, before.stockpiles);
    assert!(
        r.tracks
            .iter()
            .find(|t| t.kind == Training)
            .unwrap()
            .next
            .as_ref()
            .unwrap()
            .enabled
    );
    issue(
        &mut game,
        Command::CancelResearch {
            track: Some(Defense),
            technology: None,
        },
    );
    assert_eq!(
        frame(&game).research.unwrap().active,
        Some(research.projects[2].clone())
    );
    issue(
        &mut game,
        Command::CancelResearch {
            track: None,
            technology: None,
        },
    );
    let f = frame(&game);
    let r = f.research.unwrap();
    assert!(r.projects.is_empty() && r.active.is_none());
    assert_eq!(f.compute.research, 0);
    assert_eq!(f.stockpiles, before.stockpiles);
    assert_eq!(
        f.events
            .iter()
            .filter(|e| e.kind == "research_cancelled")
            .map(|e| e.track.unwrap())
            .collect::<Vec<_>>(),
        [Training, Defense, Inference]
    );
}

#[test]
fn same_track_projects_share_throughput_and_complete_together_after_reload() {
    use Track::Training;
    let mut game = fixture(3);
    let initial = frame(&game).training_option.unwrap();
    for id in [
        "training_2",
        "training_2_alt",
        "batch_packing",
        "sample_reuse",
    ] {
        let next = track_row(&game, Training).next.unwrap();
        assert!(next.enabled);
        assert_eq!(next.id, id);
        issue(
            &mut game,
            Command::StartResearch {
                track: Training,
                technology: None,
            },
        );
    }
    // Starting projects alone cannot unlock the next age.
    let next = choose(Training, "training_3");
    assert!(!game.preview(PLAYER, next.clone()).unwrap().enabled);
    game.advance_ticks(7);
    let before = frame(&game);
    assert_eq!(before.compute.research, 55 * 2 + 28 * 2);
    let research = before.research.unwrap();
    assert_eq!(research.projects.len(), 4);
    assert!(
        research
            .projects
            .iter()
            .all(|p| p.progress_ticks == 7 && !p.paused)
    );
    let mut game = GameSession::from_snapshot_json(&game.snapshot_json().unwrap()).unwrap();
    assert_eq!(frame(&game).research.as_ref(), Some(&research));

    let short = research.projects[2].required_ticks;
    let long = research.projects[0].required_ticks;
    game.advance_ticks(short - 7);
    assert_eq!(
        track_row(&game, Training).completed,
        ["batch_packing", "sample_reuse"]
    );
    assert_eq!(frame(&game).compute.research, 110);
    assert!(game.preview(PLAYER, next.clone()).unwrap().enabled);
    issue(&mut game, next);
    game.advance_ticks(long - short);
    let after = frame(&game);
    let projects = after.research.unwrap().projects;
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0].technology, "training_3");
    assert_eq!(projects[0].progress_ticks, long - short);
    assert_eq!(
        track_row(&game, Training).completed,
        [
            "training_2",
            "training_2_alt",
            "batch_packing",
            "sample_reuse"
        ]
    );
    let run = after.training_option.unwrap();
    assert_eq!(run.required_throughput + 50, initial.required_throughput);
    assert_eq!(run.required_ticks, 90);
}

#[test]
fn same_track_projects_pause_individually_and_smaller_projects_can_use_spare_compute() {
    use Track::Training;
    let mut game = fixture(2);
    issue(&mut game, Command::StartTraining);
    issue(&mut game, choose(Training, "training_2"));
    issue(&mut game, choose(Training, "training_2_alt"));
    game.advance_ticks(3);
    relay(&mut game, 4, RelayStatus::Disconnected);
    // The second project needs 55, but a 28-throughput project still fits.
    let paused = choose(Training, "training_2_alt");
    assert_eq!(
        game.issue_frame_command(PLAYER, paused).unwrap_err().code,
        "research_active"
    );
    issue(&mut game, choose(Training, "batch_packing"));
    game.advance_tick();
    let before = frame(&game);
    let projects = before.research.unwrap().projects;
    assert_eq!(
        projects
            .iter()
            .map(|p| (p.progress_ticks, p.paused))
            .collect::<Vec<_>>(),
        [(4, false), (3, true), (1, false)]
    );
    assert_eq!(before.compute.research, 55 + 28);
    let too_large = choose(Training, "sample_reuse");
    let preview = game.preview(PLAYER, too_large.clone()).unwrap();
    assert!(!preview.enabled);
    let err = game.issue_frame_command(PLAYER, too_large).unwrap_err();
    assert_eq!(err.code, "insufficient_throughput");
    assert_eq!(preview.reason.as_ref(), Some(&err.message));
    assert_eq!(frame(&game).stockpiles, before.stockpiles);

    let ambiguous = Command::CancelResearch {
        track: Some(Training),
        technology: None,
    };
    assert!(!game.preview(PLAYER, ambiguous.clone()).unwrap().enabled);
    assert_eq!(
        game.issue_frame_command(PLAYER, ambiguous)
            .unwrap_err()
            .code,
        "research_technology_required"
    );
    let cancel = Command::CancelResearch {
        track: Some(Training),
        technology: Some("training_2".into()),
    };
    assert!(game.preview(PLAYER, cancel.clone()).unwrap().enabled);
    issue(&mut game, cancel.clone());
    assert!(game.issue_frame_command(PLAYER, cancel).is_err());
    let current = frame(&game);
    assert_eq!(current.stockpiles, before.stockpiles);
    assert_eq!(current.compute.research, 55 + 28);
    let remaining = current.research.unwrap().projects;
    assert_eq!(remaining.len(), 2);
    assert_eq!(remaining[0].technology, "training_2_alt");
    assert!(!remaining[0].paused);
    assert_eq!(remaining[0].progress_ticks, 3);
    assert_eq!(remaining[1], projects[2]);
    issue(
        &mut game,
        Command::CancelResearch {
            track: None,
            technology: Some("batch_packing".into()),
        },
    );
    assert_eq!(frame(&game).research.unwrap().projects, remaining[..1]);
}

#[test]
fn director_accelerates_each_served_project_and_newest_resumes_with_its_progress() {
    let mut game = fixture(2);
    issue(
        &mut game,
        Command::DeployAgent {
            agent: Agent::ResearchDirector,
        },
    );
    let tracks = [Track::Inference, Track::Training, Track::Defense];
    for track in tracks {
        issue(
            &mut game,
            Command::StartResearch {
                track,
                technology: None,
            },
        );
    }
    game.advance_ticks(2);
    assert!(
        frame(&game)
            .research
            .unwrap()
            .projects
            .iter()
            .all(|p| p.progress_ticks == 3)
    );
    relay(&mut game, 4, RelayStatus::Disconnected);
    game.advance_ticks(6);
    let f = frame(&game);
    let projects = f.research.unwrap().projects;
    assert_eq!(
        projects
            .iter()
            .map(|p| (p.progress_ticks, p.paused))
            .collect::<Vec<_>>(),
        [(12, false), (12, false), (3, true)]
    );
    assert_eq!(
        f.compute.research,
        projects[0].throughput + projects[1].throughput
    );
    let start = Command::StartResearch {
        track: Track::Military,
        technology: None,
    };
    assert_eq!(
        game.issue_frame_command(PLAYER, start).unwrap_err().code,
        "insufficient_throughput"
    );
    relay(&mut game, 4, RelayStatus::Connected);
    game.advance_ticks(2);
    let f = frame(&game);
    assert_eq!(
        f.research
            .unwrap()
            .projects
            .iter()
            .map(|p| (p.progress_ticks, p.paused))
            .collect::<Vec<_>>(),
        [(15, false), (15, false), (6, false)]
    );
    assert_eq!(
        f.events
            .iter()
            .filter(|e| matches!(e.kind.as_str(), "research_paused" | "research_resumed"))
            .map(|e| (e.kind.as_str(), e.track))
            .collect::<Vec<_>>(),
        [
            ("research_paused", Some(tracks[2])),
            ("research_resumed", Some(tracks[2]))
        ]
    );
    game.advance_ticks(24);
    let f = frame(&game);
    let research = f.research.unwrap();
    assert_eq!(research.projects.len(), 1);
    assert_eq!(research.active.as_ref().unwrap().track, tracks[2]);
    assert_eq!(research.projects[0].progress_ticks, 42);
    assert_eq!(
        f.events
            .iter()
            .filter(|e| e.kind == "research_completed")
            .map(|e| e.track.unwrap())
            .collect::<Vec<_>>(),
        tracks[..2]
    );
}

#[test]
fn a_paused_larger_project_leaves_usable_compute_for_a_younger_track() {
    let mut snap = fixture(3).snapshot();
    let older = Track::Defense;
    let younger = Track::Economy;
    snap.state.players[0].research.levels.insert(older, 2);
    let mut game = GameSession::from_snapshot(snap);
    issue(&mut game, Command::StartTraining);
    issue(
        &mut game,
        Command::StartResearch {
            track: older,
            technology: None,
        },
    );
    game.advance_tick();
    relay(&mut game, 4, RelayStatus::Disconnected);
    // The remaining site can serve a level-one project while the level-two project waits.
    let r = frame(&game).research.unwrap();
    assert!(r.active.unwrap().paused);
    issue(
        &mut game,
        Command::StartResearch {
            track: younger,
            technology: None,
        },
    );
    game.advance_tick();
    let f = frame(&game);
    let r = f.research.unwrap();
    assert_eq!(r.active.as_ref(), r.projects.first());
    assert!(r.projects[0].paused && !r.projects[1].paused);
    assert_eq!(r.projects[0].progress_ticks, 1);
    assert_eq!(r.projects[1].progress_ticks, 1);
    assert_eq!(f.compute.research, r.projects[1].throughput);
}

#[test]
fn version_four_active_research_continues_through_the_abi() {
    let mut game = fixture(2);
    let track = Track::Training;
    issue(
        &mut game,
        Command::StartResearch {
            track,
            technology: None,
        },
    );
    game.advance_ticks(7);
    let mut old = serde_json::to_value(game.snapshot()).unwrap();
    old["version"] = 4.into();
    old["config"]["balance"]["skirmish"]["bot_players"] = json!([2]);
    for player in old["state"]["players"].as_array_mut().unwrap() {
        let research = player["research"].as_object_mut().unwrap();
        let projects = research.remove("projects").unwrap();
        research.insert(
            "active_project".into(),
            projects.get(0).cloned().unwrap_or(Value::Null),
        );
    }
    let log = old["event_log"].as_array_mut().unwrap();
    for kind in [
        json!("ResearchPaused"),
        json!("ResearchResumed"),
        json!("ResearchCancelled"),
        json!({"CommandApplied":{"command":"CancelResearch"}}),
    ] {
        log.push(json!({"tick_id": 0, "player_id":1, "kind":kind}));
    }
    let session_id = old["session_id"].clone();
    old["replay_log"]["accepted_commands"].as_array_mut().unwrap().push(json!({
        "session_id": session_id, "player_id":1, "issued_at_tick":0, "apply_at_tick":0, "command":"CancelResearch"
    }));
    let mut sim = Simulator::default();
    wire(&mut sim, json!({"op":"load", "snapshot":old.to_string()}));
    let f = frame(sim.session.as_ref().unwrap());
    let r = f.research.unwrap();
    assert_eq!(r.projects.len(), 1);
    assert_eq!(r.active.as_ref(), r.projects.first());
    assert_eq!(
        (r.projects[0].track, r.projects[0].progress_ticks),
        (track, 7)
    );
    wire(
        &mut sim,
        json!({"op":"command","command":{"type":"start_research","track":"inference"}}),
    );
    wire(&mut sim, json!({"op":"step", "ticks":1}));
    let saved = wire(&mut sim, json!({"op":"save"}));
    let next: Value = serde_json::from_str(saved["snapshot"].as_str().unwrap()).unwrap();
    assert_eq!(next["version"], starforge_core::SNAPSHOT_VERSION);
    let projects = &next["state"]["players"][0]["research"]["projects"];
    assert_eq!(
        (
            projects[0]["progress_ticks"].as_u64(),
            projects[1]["progress_ticks"].as_u64()
        ),
        (Some(8), Some(1))
    );
}

fn choose(track: Track, id: &str) -> Command {
    Command::StartResearch {
        track,
        technology: Some(id.into()),
    }
}

fn track_row(game: &GameSession, track: Track) -> starforge_core::frame::ResearchTrack {
    frame(game)
        .research
        .unwrap()
        .tracks
        .into_iter()
        .find(|t| t.kind == track)
        .unwrap()
}

fn finish_project(game: &mut GameSession, command: Command) {
    issue(game, command);
    let mut snap = game.snapshot();
    let project = snap.state.players[0].research.projects.last_mut().unwrap();
    project.progress_ticks = project.required_ticks - 1;
    *game = GameSession::from_snapshot(snap);
    game.advance_tick();
}

#[test]
fn research_catalog_matches_every_independently_purchasable_project() {
    let base = fixture(4);
    let guide = base.guide_rules(MatchMode::Full);
    let nodes = guide["unlocks"].as_array().unwrap();
    let mut ids = std::collections::BTreeSet::new();
    for track in frame(&base).research.unwrap().tracks {
        let mut game = base.clone();
        let mut path = Vec::new();
        for option in track.options {
            let entry = nodes.iter().find(|n| n["id"] == option.id).unwrap();
            assert!(ids.insert(option.id.clone()));
            assert_eq!(entry["level"], option.level);
            assert_eq!(entry["name"], option.name);
            assert_eq!(entry["gain"], option.effect);
            assert_eq!(entry["description"], option.effect);
            assert_eq!(entry["ticks"], option.ticks);
            assert_eq!(entry["throughput"], option.throughput);
            assert_eq!(entry["cost"], json!(option.cost));
            assert_eq!(entry["specialization"], false);
            assert!(entry["alternative"].is_null());
            assert!(!entry["bonuses"].as_object().unwrap().is_empty());
            assert_eq!(option.enabled, option.level == track.min_level);

            let command = choose(track.kind, &option.id);
            let preview = game.preview(PLAYER, command.clone()).unwrap();
            assert!(preview.enabled, "{}", option.id);
            assert_eq!(preview.ticks, Some(option.ticks));
            finish_project(&mut game, command.clone());
            assert!(!game.preview(PLAYER, command).unwrap().enabled);
            path.push(option.id.clone());
            let row = track_row(&game, track.kind);
            assert_eq!(row.completed, path);
            assert!(!row.effect.unwrap().is_empty());
            assert!(row.options.iter().all(|other| other.id != option.id));
        }
        let row = track_row(&game, track.kind);
        assert!(row.options.is_empty() && row.next.is_none());
    }
    assert_eq!(ids.len(), 61);
    assert_eq!(
        nodes.iter().filter(|n| n["kind"] == "research").count(),
        ids.len()
    );
}

#[test]
fn version_seven_research_without_choices_keeps_its_embedded_rules() {
    let mut game = fixture(3);
    let track = Track::Training;
    issue(
        &mut game,
        Command::StartResearch {
            track,
            technology: None,
        },
    );
    game.advance_ticks(4);
    let mut old = serde_json::to_value(game.snapshot()).unwrap();
    old["version"] = 7.into();
    for levels in old["config"]["balance"]["mind"]["tracks"]
        .as_object_mut()
        .unwrap()
        .values_mut()
    {
        for tech in levels.as_object_mut().unwrap().values_mut() {
            tech.as_object_mut().unwrap().remove("alternative");
            tech.as_object_mut().unwrap().remove("extras");
        }
    }
    for event in old["event_log"].as_array_mut().unwrap() {
        if let Some(start) = event["kind"]
            .get_mut("ResearchProjectStarted")
            .and_then(Value::as_object_mut)
        {
            start.remove("name");
        }
    }
    let mut game =
        GameSession::from_snapshot(starforge_core::Snapshot::from_json(&old.to_string()).unwrap());
    let active = frame(&game).research.unwrap().active.unwrap();
    assert_eq!(active.technology, "training_2");
    assert_eq!(active.progress_ticks, 4);
    game.advance_ticks(active.required_ticks - 4);
    let row = frame(&game)
        .research
        .unwrap()
        .tracks
        .into_iter()
        .find(|t| t.kind == track)
        .unwrap();
    assert_eq!(row.completed, ["training_2"]);
    assert!(row.choice_levels.is_empty());
    assert_eq!(row.options.len(), 2);
    assert_eq!(row.next.unwrap().id, "training_3");
    assert!(
        !game
            .preview(PLAYER, choose(track, "training_3_alt"))
            .unwrap()
            .enabled
    );
    issue(&mut game, choose(track, "training_3"));
}

#[test]
fn research_choices_survive_pause_reload_and_completion_without_granting_both_paths() {
    use Track::Training;
    let mut game = fixture(3);
    let initial = frame(&game);
    let before = initial.training_option.unwrap();
    let project = choose(Training, "training_2_alt");
    let q = game.preview(PLAYER, project.clone()).unwrap();
    assert!(q.enabled);
    assert_eq!(
        q.cost,
        game.preview(PLAYER, choose(Training, "training_2"))
            .unwrap()
            .cost
    );
    issue(&mut game, project);
    game.advance_ticks(2);
    relay(&mut game, 1, RelayStatus::Disconnected);
    relay(&mut game, 4, RelayStatus::Disconnected);
    game.advance_tick();
    let save = game.snapshot().to_json().unwrap();
    let mut game = GameSession::from_snapshot(starforge_core::Snapshot::from_json(&save).unwrap());
    let running = frame(&game).research.unwrap().active.unwrap();
    assert!(running.paused);
    assert_eq!(running.name, "Gradient Accumulation");
    assert_eq!(running.technology, "training_2_alt");
    assert!(
        !game
            .preview(PLAYER, choose(Training, "training_2"))
            .unwrap()
            .enabled
    );
    relay(&mut game, 1, RelayStatus::Connected);
    relay(&mut game, 4, RelayStatus::Connected);
    game.advance_ticks(running.required_ticks - running.progress_ticks);
    let finished = frame(&game);
    let after = finished.training_option.unwrap();
    assert_eq!(after.required_throughput + 50, before.required_throughput);
    assert_eq!(after.required_ticks, before.required_ticks);
    assert!(
        finished
            .events
            .iter()
            .any(|e| e.kind == "research_completed" && e.text.contains(&running.name))
    );
    let row = finished
        .research
        .unwrap()
        .tracks
        .into_iter()
        .find(|t| t.kind == Training)
        .unwrap();
    assert_eq!(row.completed, ["training_2_alt"]);
    let next = row.next.unwrap();
    assert_eq!(next.id, "training_3");
    assert!(next.effect.contains("10%"));
    issue(&mut game, choose(Training, &next.id));
    game.advance_ticks(next.ticks);
    let save = game.snapshot().to_json().unwrap();
    let game = GameSession::from_snapshot(starforge_core::Snapshot::from_json(&save).unwrap());
    let mixed = frame(&game);
    let training = mixed.training_option.unwrap();
    assert_eq!(training.required_ticks, 90);
    assert_eq!(training.required_throughput, after.required_throughput);
    let row = mixed
        .research
        .unwrap()
        .tracks
        .into_iter()
        .find(|t| t.kind == Training)
        .unwrap();
    assert_eq!(row.completed, ["training_2_alt", "training_3"]);
    let effects = row.effect.unwrap();
    assert!(effects.contains("10%") && effects.contains("50"));
}

#[test]
fn stale_or_cross_track_research_ids_are_rejected_before_payment() {
    let mut game = fixture(3);
    let initial = frame(&game);
    for cmd in [
        choose(Track::Training, "training_7"),
        choose(Track::Training, "inference_2_alt"),
        choose(Track::Economy, "economy_1_alt"),
        choose(Track::Defense, ""),
    ] {
        let quote = game.preview(PLAYER, cmd.clone()).unwrap();
        assert!(!quote.enabled);
        let error = game.issue_frame_command(PLAYER, cmd).unwrap_err();
        assert_eq!(error.code, "invalid_technology");
        assert_eq!(quote.reason.as_ref(), Some(&error.message));
    }
    assert_eq!(frame(&game).stockpiles, initial.stockpiles);
    assert!(frame(&game).research.unwrap().projects.is_empty());
}

#[test]
fn research_allows_backfill_and_concurrent_final_age_tracks() {
    use Track::{Military, Training};
    let mut snap = fixture(4).snapshot();
    snap.state.players[0]
        .research
        .levels
        .extend([(Training, 3), (Military, 3)]);
    let mut game = GameSession::from_snapshot(snap);
    let alt = choose(Training, "training_4_alt");
    let standard = choose(Training, "training_4");
    let opposite = choose(Military, "military_4_alt");
    issue(&mut game, alt.clone());
    assert!(game.preview(PLAYER, standard.clone()).unwrap().enabled);
    assert!(game.preview(PLAYER, opposite.clone()).unwrap().enabled);
    issue(
        &mut game,
        Command::CancelResearch {
            track: Some(Training),
            technology: None,
        },
    );
    assert!(game.preview(PLAYER, alt.clone()).unwrap().enabled);
    issue(&mut game, standard);
    issue(&mut game, opposite);
    game.advance_ticks(130);
    assert_eq!(track_row(&game, Training).level, 4);
    assert_eq!(track_row(&game, Military).level, 4);
    finish_project(&mut game, alt);
    let default = Command::StartResearch {
        track: Training,
        technology: None,
    };
    assert_eq!(
        track_row(&game, Training).next.unwrap().id,
        "training_2_alt"
    );
    finish_project(&mut game, default);
    let row = track_row(&game, Training);
    assert_eq!(row.level, 4);
    assert_eq!(
        row.completed,
        [
            "training_2",
            "training_2_alt",
            "training_3",
            "training_4",
            "training_4_alt"
        ]
    );
}

#[test]
fn research_extras_pay_half_rounded_up_and_open_the_next_age_without_free_bonuses() {
    use Track::Training;
    let mut game = fixture(4);
    let blocked = choose(Training, "training_3");
    assert_eq!(
        game.issue_frame_command(PLAYER, blocked.clone())
            .unwrap_err()
            .code,
        "research_prerequisite"
    );
    let before = frame(&game);
    let extra = choose(Training, "batch_packing");
    let preview = game.preview(PLAYER, extra.clone()).unwrap();
    assert_eq!(preview.ticks, Some(25));
    issue(&mut game, extra.clone());
    let running = frame(&game);
    let active = running.research.unwrap().active.unwrap();
    assert_eq!(active.throughput, 28);
    assert_eq!(active.technology, "batch_packing");
    assert_eq!(before.stockpiles.common - running.stockpiles.common, 100);
    assert_eq!(
        before.stockpiles.volatiles - running.stockpiles.volatiles,
        60
    );
    assert_eq!(before.stockpiles.rare - running.stockpiles.rare, 88);
    game.advance_ticks(active.required_ticks);
    let mut game = GameSession::from_snapshot(
        starforge_core::Snapshot::from_json(&game.snapshot().to_json().unwrap()).unwrap(),
    );
    let row = track_row(&game, Training);
    assert_eq!(row.completed, ["batch_packing"]);
    assert_eq!(row.next.unwrap().id, "training_3");
    assert!(game.preview(PLAYER, blocked).unwrap().enabled);
    assert_eq!(
        frame(&game).training_option.unwrap().required_ticks,
        before.training_option.unwrap().required_ticks
    );
    let balance = frame(&game).stockpiles;
    assert!(game.issue_frame_command(PLAYER, extra).is_err());
    assert_eq!(frame(&game).stockpiles, balance);
    finish_project(&mut game, choose(Training, "training_3_alt"));
    finish_project(&mut game, choose(Training, "training_2"));
    let row = track_row(&game, Training);
    assert_eq!(row.level, 3);
    assert_eq!(
        row.completed,
        ["training_2", "batch_packing", "training_3_alt"]
    );
    assert_eq!(frame(&game).training_option.unwrap().required_ticks, 90);
}

#[test]
fn research_legacy_alternate_in_flight_is_preserved_when_backfilling() {
    use Track::Training;
    let mut snap = fixture(3).snapshot();
    snap.state.players[0].research.levels.insert(Training, 2);
    snap.state.players[0]
        .research
        .alternatives
        .insert(Training, [2].into());
    let mut game = GameSession::from_snapshot(snap);
    issue(&mut game, choose(Training, "training_3_alt"));
    let mut old = game.snapshot();
    let active = &mut old.state.players[0].research.projects[0];
    active.technology = None;
    active.alternative = true;
    let mut game = GameSession::from_snapshot(
        starforge_core::Snapshot::from_json(&old.to_json().unwrap()).unwrap(),
    );
    let resumed = frame(&game).research.unwrap().active.unwrap();
    assert_eq!(resumed.technology, "training_3_alt");
    game.advance_ticks(resumed.required_ticks);
    assert_eq!(
        track_row(&game, Training).completed,
        ["training_2_alt", "training_3_alt"]
    );
    assert_eq!(frame(&game).training_option.unwrap().required_ticks, 100);
    finish_project(&mut game, choose(Training, "training_2"));
    assert_eq!(
        track_row(&game, Training).completed,
        ["training_2", "training_2_alt", "training_3_alt"]
    );
    assert_eq!(frame(&game).training_option.unwrap().required_ticks, 90);
}

#[test]
fn research_arsenal_permission_counts_once_per_age() {
    use Track::Military;
    let mut game = fixture(4);
    for id in [
        "troop_drills",
        "raid_drives",
        "military_3",
        "military_3_alt",
        "ship_assembly",
    ] {
        finish_project(&mut game, choose(Military, id));
        let row = track_row(&game, Military);
        let gain = row.effect.unwrap();
        assert!(!gain.contains("destructive"));
        if row.level == 3 {
            assert!(gain.contains("crippling"));
            assert!(
                row.options
                    .iter()
                    .filter(|o| o.level == 3)
                    .all(|o| !o.effect.contains("crippling"))
            );
        }
    }
    finish_project(&mut game, choose(Military, "forward_bases"));
    assert!(
        track_row(&game, Military)
            .effect
            .unwrap()
            .contains("destructive")
    );
}

#[test]
fn embodied_intelligence_accelerates_connected_construction_at_the_quoted_rate() {
    let mut snap = fixture(4).snapshot();
    let track = Track::Economy;
    snap.state.players[0].research.levels.insert(track, 2);
    let mine = |game: &GameSession| {
        frame(game).bodies[0]
            .infrastructure
            .as_ref()
            .unwrap()
            .iter()
            .find(|i| i.kind == "mining_site")
            .unwrap()
            .clone()
    };
    let mut game = GameSession::from_snapshot(snap);
    let mut previous = mine(&game).upgrade.unwrap().ticks;
    for duration in [90, 130] {
        issue(
            &mut game,
            Command::StartResearch {
                track,
                technology: None,
            },
        );
        game.advance_ticks(duration);
        let ticks = mine(&game).upgrade.unwrap().ticks;
        assert!(ticks < previous);
        previous = ticks;
        let mut building = game.clone();
        issue(
            &mut building,
            Command::Upgrade {
                body: 1,
                infra: Kind::MiningSite,
            },
        );
        building.advance_ticks(ticks - 1);
        assert!(mine(&building).project.is_some());
        building.advance_tick();
        assert_eq!(mine(&building).level, 2);
    }
}

#[test]
fn technology_levels_change_real_production_travel_wear_sensors_and_combat() {
    let mut s = fixture(3);
    s.issue_frame_command(PLAYER, Command::Survey { target: 2 })
        .unwrap();
    s.advance_ticks(110);
    let tracks = frame(&s).research.unwrap().tracks;
    for t in tracks {
        for level in t.min_level..=3 {
            let before = frame(&s);
            let wear = s.state().locations[0]
                .infrastructure
                .iter()
                .find(|i| i.kind == Kind::Datacenter)
                .unwrap()
                .wear;
            let quote = before
                .research
                .as_ref()
                .unwrap()
                .tracks
                .iter()
                .find(|x| x.kind == t.kind)
                .unwrap()
                .next
                .clone()
                .unwrap();
            issue(
                &mut s,
                Command::StartResearch {
                    track: t.kind,
                    technology: None,
                },
            );
            // Keep the experiment short enough to exclude unrelated wear transitions.
            let mut snap = s.snapshot();
            snap.state.players[0].research.projects[0].progress_ticks = quote.ticks - 1;
            s = GameSession::from_snapshot(snap);
            s.advance_tick();
            let f = frame(&s);
            let row = f
                .research
                .as_ref()
                .unwrap()
                .tracks
                .iter()
                .find(|x| x.kind == t.kind)
                .unwrap();
            assert_eq!(row.level, level);
            let totals = &s.config().balance.mind.as_ref().unwrap().tracks[&t.kind][&level];
            assert_eq!(row.effect.as_ref(), Some(&totals.description()));
            assert_eq!(row.completed.last(), Some(&quote.id));
            match t.kind {
                Track::Training => assert!(
                    f.training_option.unwrap().required_ticks
                        < before.training_option.unwrap().required_ticks
                ),
                Track::Inference => {
                    assert!(f.compute.energy > before.compute.energy);
                    assert!(f.compute.capacity > before.compute.capacity);
                }
                Track::Economy => {
                    assert!(f.income.common >= before.income.common);
                    if level > 1 {
                        assert!(f.bodies.iter().zip(&before.bodies).any(|(now, old)| {
                            now.survey
                                .as_ref()
                                .zip(old.survey.as_ref())
                                .is_some_and(|(a, b)| a.ticks < b.ticks)
                        }));
                    }
                }
                Track::Military => {
                    assert!(
                        f.bodies[1].assault.as_ref().unwrap().strength
                            > before.bodies[1].assault.as_ref().unwrap().strength
                    );
                    assert!(f.bodies[0].garrison > before.bodies[0].garrison);
                    assert_eq!(row.effect.as_ref().unwrap().contains("arsenal"), level == 3);
                }
                Track::Defense => {
                    assert!(f.bodies[0].sensor_radius > before.bodies[0].sensor_radius);
                    s.advance_ticks(100);
                    let current = s.state().locations[0]
                        .infrastructure
                        .iter()
                        .find(|i| i.kind == Kind::Datacenter)
                        .unwrap()
                        .wear;
                    assert!(current - wear <= u32::from(100 - 10 * (level - 1)) * 2 + 2);
                }
            }
        }
    }
}

#[test]
fn connected_agents_apply_tier_strength_and_act_at_ordinary_prices() {
    for tier in 2..=4 {
        for role in [
            Agent::EconomicOptimizer,
            Agent::ScoutDirector,
            Agent::ResearchDirector,
            Agent::MaintenanceOverseer,
            Agent::BattleCoordinator,
            Agent::LogisticsCoordinator,
        ] {
            let mut s = fixture(tier);
            let mut control = s.clone();
            let before = frame(&s);
            issue(&mut s, Command::DeployAgent { agent: role });
            let f = frame(&s);
            let agent = f.agents.iter().find(|a| a.kind == role).unwrap();
            assert!(agent.active && !agent.suspended);
            assert_eq!(f.compute.free + agent.throughput, before.compute.free);
            match role {
                Agent::EconomicOptimizer => {
                    let quote = |f: &Frame| {
                        f.bodies[0]
                            .infrastructure
                            .as_ref()
                            .unwrap()
                            .iter()
                            .find(|i| i.kind == "mining_site")
                            .unwrap()
                            .upgrade
                            .as_ref()
                            .unwrap()
                            .ticks
                    };
                    assert!(quote(&f) < quote(&before));
                    issue(
                        &mut s,
                        Command::Upgrade {
                            body: 1,
                            infra: Kind::MiningSite,
                        },
                    );
                    s.advance_ticks(quote(&f) - 1);
                    assert!(
                        frame(&s).bodies[0]
                            .infrastructure
                            .as_ref()
                            .unwrap()
                            .iter()
                            .any(|i| i.kind == "mining_site" && i.project.is_some())
                    );
                    s.advance_tick();
                    assert_eq!(
                        frame(&s).bodies[0]
                            .infrastructure
                            .as_ref()
                            .unwrap()
                            .iter()
                            .find(|i| i.kind == "mining_site")
                            .unwrap()
                            .level,
                        2
                    );
                }
                Agent::ScoutDirector => {
                    assert!(f.bodies[0].sensor_radius > before.bodies[0].sensor_radius);
                    relay(&mut s, 4, RelayStatus::Disconnected);
                    assert_eq!(
                        frame(&s).bodies[3].sensor_radius,
                        before.bodies[3].sensor_radius
                    );
                    s.advance_ticks(24);
                    assert!(
                        frame(&s)
                            .events
                            .iter()
                            .any(|e| e.kind == "agent_acted" && e.text.contains("survey"))
                    );
                }
                Agent::ResearchDirector => {
                    for game in [&mut s, &mut control] {
                        issue(
                            game,
                            Command::StartResearch {
                                track: Track::Training,
                                technology: None,
                            },
                        );
                        game.advance_ticks(20);
                    }
                    assert!(
                        frame(&s).research.unwrap().active.unwrap().progress_ticks
                            > frame(&control)
                                .research
                                .unwrap()
                                .active
                                .unwrap()
                                .progress_ticks
                    );
                }
                Agent::MaintenanceOverseer => {
                    s.advance_ticks(40);
                    control.advance_ticks(40);
                    let wear = |s: &GameSession| {
                        s.state().locations[0]
                            .infrastructure
                            .iter()
                            .find(|i| i.kind == Kind::Datacenter)
                            .unwrap()
                            .wear
                    };
                    assert!(wear(&s) < wear(&control));
                    let mut snap = s.snapshot();
                    let threshold = snap.config.balance.wear.degraded;
                    let mine = snap.state.locations[0]
                        .infrastructure
                        .iter_mut()
                        .find(|i| i.kind == Kind::MiningSite)
                        .unwrap();
                    mine.wear = threshold;
                    mine.condition = Condition::Degraded;
                    s = GameSession::from_snapshot(snap);
                    let f = frame(&s);
                    let cost = f.bodies[0]
                        .infrastructure
                        .as_ref()
                        .unwrap()
                        .iter()
                        .find(|i| i.kind == "mining_site")
                        .unwrap()
                        .repair
                        .as_ref()
                        .unwrap()
                        .cost
                        .common;
                    s.advance_tick();
                    let after = frame(&s);
                    assert!(after.events.iter().any(|e| e.kind == "agent_acted"));
                    assert_eq!(
                        after.stockpiles.common + cost,
                        f.stockpiles.common + f.income.common
                    );
                }
                Agent::BattleCoordinator => {
                    assert!(f.bodies[0].garrison > before.bodies[0].garrison);
                    relay(&mut s, 4, RelayStatus::Disconnected);
                    assert_eq!(frame(&s).bodies[3].garrison, before.bodies[3].garrison);
                }
                Agent::LogisticsCoordinator => assert!(
                    f.bodies[1].survey.as_ref().unwrap().ticks
                        < before.bodies[1].survey.as_ref().unwrap().ticks
                ),
            }
        }
    }
}

fn ascension_ready() -> GameSession {
    let mut s = fixture(4);
    issue(
        &mut s,
        Command::Upgrade {
            body: 4,
            infra: Kind::AscensionComplex,
        },
    );
    s.advance_ticks(32);
    let mut snap = s.snapshot();
    snap.state.players[1].model_tier = 2;
    snap.state.locations[1].military.forces = starforge_core::war::Forces {
        ships: 2,
        troops: 3,
    };
    // A hostile assault can take this site if its owner leaves it unguarded.
    snap.state.locations[3]
        .infrastructure
        .retain(|i| i.kind != Kind::MilitaryWorks);
    snap.state.locations[1]
        .infrastructure
        .push(build(Kind::MilitaryWorks, 4));
    snap.state.players[1].treasury = snap.state.players[0].treasury.clone();
    snap.state.locations[1].stockpiles = snap.state.locations[0].stockpiles.clone();
    snap.config
        .balance
        .training_tiers
        .get_mut(&5)
        .unwrap()
        .required_throughput = 250;
    GameSession::from_snapshot(snap)
}

#[test]
fn public_ascension_persists_across_load_and_survives_both_interruptions() {
    let mut s = ascension_ready();
    let enemy = PlayerId(2);
    assert!(s.frame(enemy, 0).unwrap().bodies[3].owner.is_none());
    issue(
        &mut s,
        Command::DeployAgent {
            agent: Agent::ResearchDirector,
        },
    );
    issue(
        &mut s,
        Command::StartResearch {
            track: Track::Training,
            technology: None,
        },
    );
    let option = frame(&s).training_option.unwrap();
    assert_eq!((option.kind.as_str(), option.site), ("ascension", Some(4)));
    issue(&mut s, Command::StartTraining);
    s.advance_ticks(4);
    let rival = s.frame(enemy, 0).unwrap();
    assert_eq!(rival.bodies[3].owner, Some(Owner::Rival));
    assert!(rival.bodies[3].traits.is_none());
    let run = rival.rival.unwrap().training.unwrap();
    assert_eq!((run.kind.as_str(), run.site), ("ascension", Some(4)));
    assert!(
        rival
            .events
            .iter()
            .any(|e| e.kind == "rival_ascension_started" && e.body == Some(4))
    );
    let mut copy = GameSession::from_snapshot_json(&s.snapshot_json().unwrap()).unwrap();
    for game in [&mut s, &mut copy] {
        let progress = frame(game).training.unwrap().progress_ticks;
        relay(game, 1, RelayStatus::Disconnected);
        game.advance_ticks(5);
        let held = frame(game).training.unwrap();
        assert!(held.stalled);
        assert_eq!(held.progress_ticks, progress);
        relay(game, 1, RelayStatus::Connected);
        game.advance_tick();
        relay(game, 4, RelayStatus::Disconnected);
        game.advance_ticks(7);
        let held = frame(game).training.unwrap();
        assert_eq!(held.progress_ticks, progress + 1);
        relay(game, 4, RelayStatus::Connected);
        game.advance_tick();
        let f = frame(game);
        keys(
            &serde_json::to_value(f.training).unwrap(),
            "interruption kind site target_tier target_name progress_ticks required_ticks required_throughput stalled",
        );
        assert_eq!(
            f.events
                .iter()
                .filter(|e| e.kind == "ascension_interrupted")
                .count(),
            2
        );
        assert_eq!(
            f.events
                .iter()
                .filter(|e| e.kind == "ascension_resumed")
                .count(),
            2
        );
        game.advance_ticks(200);
        let f = frame(game);
        assert_eq!(f.model.tier, 5);
        assert_eq!(f.r#match.outcome.unwrap().path, "model");
        assert_eq!(
            game.frame(enemy, 0)
                .unwrap()
                .r#match
                .outcome
                .unwrap()
                .winner,
            Owner::Rival
        );
    }
    assert_eq!(s.state_hash(), copy.state_hash());
    assert_eq!(s.event_log(), copy.event_log());
}
#[test]
fn site_cut_alone_interrupts_and_capture_or_offline_complex_loses_run() {
    let mut s = ascension_ready();
    let enemy = PlayerId(2);
    s.issue_frame_command(enemy, Command::Survey { target: 4 })
        .unwrap();
    s.advance_ticks(110);
    let mut snap = s.snapshot();
    snap.config
        .balance
        .training_tiers
        .get_mut(&5)
        .unwrap()
        .required_throughput = 110;
    snap.config
        .balance
        .training_tiers
        .get_mut(&5)
        .unwrap()
        .required_ticks = 600;
    let mut s = GameSession::from_snapshot(snap);
    issue(&mut s, Command::StartTraining);
    s.issue_frame_command(enemy, Command::Raid { target: 4 })
        .unwrap();
    let eta = s.state().transits[0].eta_tick.0;
    s.advance_ticks((eta - s.current_tick().0) as u32);
    let f = frame(&s);
    assert!(f.compute.training >= 110 && f.training.unwrap().stalled);
    let progress = frame(&s).training.unwrap().progress_ticks;
    s.advance_ticks(5);
    assert_eq!(frame(&s).training.unwrap().progress_ticks, progress);
    let remaining = frame(&s).bodies[3]
        .relay
        .as_ref()
        .unwrap()
        .restore_ticks
        .unwrap();
    s.advance_ticks(remaining as u32 + 1);
    assert!(frame(&s).training.unwrap().progress_ticks > progress);
    let mut damage = s.snapshot();
    let complex = damage.state.locations[3]
        .infrastructure
        .iter_mut()
        .find(|i| i.kind == Kind::AscensionComplex)
        .unwrap();
    complex.wear = damage.config.balance.wear.offline;
    complex.condition = Condition::Offline;
    let lost = GameSession::from_snapshot(damage);
    assert!(frame(&lost).training.is_none() && !frame(&lost).training_option.unwrap().enabled);
    s.issue_frame_command(enemy, Command::Assault { target: 4 })
        .unwrap();
    s.advance_ticks(330);
    let f = frame(&s);
    assert!(f.training.is_none());
    assert_eq!(f.training_option.unwrap().site, None);
    assert!(
        f.events
            .iter()
            .any(|e| e.kind == "ascension_interrupted" && e.text.contains("lost"))
    );
    // The captor can complete a fresh sequence from seat two.
    let mut snap = s.snapshot();
    snap.state.players[1].model_tier = 4;
    snap.config
        .balance
        .training_tiers
        .get_mut(&5)
        .unwrap()
        .required_ticks = 100;
    let mut s = GameSession::from_snapshot(snap);
    // Captured production transfers degraded and has to recover before funding a new channel.
    for infra in [
        Kind::Datacenter,
        Kind::EnergyProducer,
        Kind::AscensionComplex,
    ] {
        s.issue_frame_command(enemy, Command::Repair { body: 4, infra })
            .unwrap();
    }
    s.advance_ticks(100);
    let option = s.frame(enemy, 0).unwrap().training_option.unwrap();
    assert!(option.enabled, "{:?}", option.blockers);
    s.issue_frame_command(enemy, Command::StartTraining)
        .unwrap();
    assert_eq!(
        s.frame(enemy, 0).unwrap().training.unwrap().progress_ticks,
        0
    );
    s.advance_ticks(900);
    assert_eq!(frame(&s).r#match.outcome.unwrap().winner, Owner::Rival);
    assert_eq!(
        s.frame(enemy, 0).unwrap().r#match.outcome.unwrap().winner,
        Owner::You
    );
}

#[test]
fn each_bot_repeats_legal_orders_and_hash_through_both_match_modes() {
    use starforge_core::{EventKind, config::Personality};
    for mode in [MatchMode::Skirmish, MatchMode::Full] {
        for persona in [
            Personality::Easy,
            Personality::Standard,
            Personality::Aggressor,
        ] {
            let mut snap = new_game(42, mode).unwrap().snapshot();
            let bots = snap.config.balance.skirmish.as_mut().unwrap();
            bots.bot_players = vec![PLAYER, PlayerId(2)];
            bots.personalities.insert(PLAYER, persona);
            let mut a = GameSession::from_snapshot(snap);
            let mut b = a.clone();
            a.advance_ticks(5000);
            b.advance_ticks(5000);
            assert!(frame(&a).r#match.outcome.is_some(), "{mode:?} {persona:?}");
            assert_eq!(a.state_hash(), b.state_hash());
            assert_eq!(a.replay_log(), b.replay_log());
            assert!(
                !a.event_log()
                    .iter()
                    .any(|e| matches!(e.kind, EventKind::CommandRejected { .. }))
            );
        }
    }
}

#[test]
fn suspended_agents_leave_no_passive_bonus_or_autonomous_orders() {
    for agent in [
        Agent::MaintenanceOverseer,
        Agent::EconomicOptimizer,
        Agent::LogisticsCoordinator,
        Agent::ScoutDirector,
        Agent::ResearchDirector,
        Agent::BattleCoordinator,
    ] {
        let mut snap = fixture(2).snapshot();
        snap.config
            .balance
            .training_tiers
            .get_mut(&3)
            .unwrap()
            .required_throughput = 180;
        let mut s = GameSession::from_snapshot(snap);
        issue(&mut s, Command::DeployAgent { agent });
        issue(&mut s, Command::StartTraining);
        relay(&mut s, 4, RelayStatus::Disconnected);
        let f = frame(&s);
        assert!(f.agents.iter().find(|a| a.kind == agent).unwrap().suspended);
        let mut retired = s.clone();
        issue(&mut retired, Command::RetireAgent { agent });
        for game in [&mut s, &mut retired] {
            issue(
                game,
                Command::Upgrade {
                    body: 1,
                    infra: Kind::MiningSite,
                },
            );
            issue(game, Command::Survey { target: 2 });
            let mut snap = game.snapshot();
            let damaged = snap.state.locations[0]
                .infrastructure
                .iter_mut()
                .find(|i| i.kind == Kind::MilitaryWorks)
                .unwrap();
            damaged.wear = snap.config.balance.wear.degraded;
            *game = GameSession::from_snapshot(snap);
            game.advance_ticks(40);
        }
        let f = frame(&s);
        let other = frame(&retired);
        assert_eq!(f.bodies, other.bodies);
        assert_eq!(f.stockpiles, other.stockpiles);
        assert_eq!(s.state().locations, retired.state().locations);
        assert!(!f.events.iter().any(|e| e.kind == "agent_acted"));
    }
}

#[test]
fn reliability_and_logistics_shorten_cuts_at_the_strength_held_on_impact() {
    for level in 0..=2 {
        for logistics in [false, true] {
            let mut snap = fixture(3).snapshot();
            snap.state.players[1].model_tier = 2;
            snap.state.players[0]
                .research
                .levels
                .insert(Track::Defense, if level == 0 { 0 } else { level + 1 });
            snap.state.locations[3]
                .infrastructure
                .retain(|i| i.kind != Kind::MilitaryWorks);
            let mut s = GameSession::from_snapshot(snap);
            if logistics {
                issue(
                    &mut s,
                    Command::DeployAgent {
                        agent: Agent::LogisticsCoordinator,
                    },
                );
            }
            let enemy = PlayerId(2);
            for c in [Command::Survey { target: 4 }, Command::Raid { target: 4 }] {
                s.issue_frame_command(enemy, c).unwrap();
                let eta = s.state().transits[0].eta_tick.0;
                s.advance_ticks((eta - s.current_tick().0) as u32);
            }
            let duration = frame(&s).bodies[3]
                .relay
                .as_ref()
                .unwrap()
                .restore_ticks
                .unwrap();
            assert_eq!(
                duration,
                54 * (100 - 10 * u32::from(level) - 25 * u32::from(logistics)) / 100
            );
        }
    }
}

#[test]
fn complex_gate_and_tier_efficiency_match_the_displayed_options() {
    for tier in 1..=4 {
        let mut s = fixture(tier);
        let f = frame(&s);
        let (energy, cap) = (f.compute.energy, f.compute.capacity);
        let efficiency = [0, 0, 8, 12][usize::from(tier - 1)];
        assert_eq!(
            (energy, cap),
            (
                2 * (240 * (100 + efficiency) / 100),
                2 * (200 * (100 + efficiency) / 100)
            )
        );
        let option = |f: &Frame| {
            f.bodies[0]
                .infrastructure
                .as_ref()
                .unwrap()
                .iter()
                .find(|i| i.kind == "ascension_complex")
                .unwrap()
                .upgrade
                .clone()
                .unwrap()
        };
        assert_eq!(option(&f).enabled, tier == 4);
        if tier < 4 {
            let err = s
                .issue_frame_command(
                    PLAYER,
                    Command::Upgrade {
                        body: 1,
                        infra: Kind::AscensionComplex,
                    },
                )
                .unwrap_err();
            assert_eq!(Some(err.message), option(&f).reason);
        }
        assert!(!f.model.benefits.is_empty());
        let mut snap = s.snapshot();
        snap.state.locations[0]
            .infrastructure
            .iter_mut()
            .find(|i| i.kind == Kind::Datacenter)
            .unwrap()
            .tier = 3;
        assert!(!option(&frame(&GameSession::from_snapshot(snap))).enabled);
    }
}

#[test]
fn scout_launches_from_the_nearest_connected_origin_and_pays_the_whole_quote() {
    use starforge_core::orbit::{distance, position};
    let mut s = fixture(2);
    issue(
        &mut s,
        Command::DeployAgent {
            agent: Agent::ScoutDirector,
        },
    );
    s.advance_ticks(23);
    assert!(frame(&s).transits.is_empty());
    let mut manual = s.clone();
    issue(
        &mut manual,
        Command::RetireAgent {
            agent: Agent::ScoutDirector,
        },
    );
    manual.advance_tick();
    s.advance_tick();
    let f = frame(&manual);
    let point = |id| {
        position(id, f.tick, f.bodies.len(), |id| {
            f.bodies.iter().find(|b| b.id == id).map(|b| b.orbit)
        })
        .unwrap()
    };
    let mut candidates = Vec::new();
    for target in f
        .bodies
        .iter()
        .filter(|b| b.survey.as_ref().is_some_and(|o| o.enabled))
    {
        for origin in f.bodies.iter().filter(|b| b.connected == Some(true)) {
            candidates.push((
                distance(point(origin.id), point(target.id)),
                target.id,
                origin.id,
            ));
        }
    }
    let (_, destination, origin) = candidates.into_iter().min().unwrap();
    let automated = frame(&s);
    assert_eq!(automated.transits.len(), 1);
    let flight = &automated.transits[0];
    assert_eq!((flight.destination, flight.origin), (destination, origin));
    let quote = &f
        .bodies
        .iter()
        .find(|b| b.id == destination)
        .unwrap()
        .survey
        .as_ref()
        .unwrap()
        .cost;
    assert_eq!(
        f.stockpiles.common,
        automated.stockpiles.common + quote.common
    );
    assert_eq!(
        f.stockpiles.volatiles,
        automated.stockpiles.volatiles + quote.volatiles
    );
    assert_eq!(f.stockpiles.rare, automated.stockpiles.rare + quote.rare);
}

#[test]
fn legacy_rules_with_five_tiers_keep_their_original_map_and_budget() {
    let mut rules =
        parse_ruleset_document(include_str!("../../../content/ruleset.skirmish.yaml")).unwrap();
    rules.balance.mind = None;
    rules.balance.final_tier = 5;
    rules.world.body_count_min = 16;
    rules.world.body_count_max = 16;
    let scenario =
        parse_scenario_document(include_str!("../../../scenarios/skirmish.yaml")).unwrap();
    let compiled = compile_scenario_bundle(&rules, &scenario).unwrap();
    let s = GameSession::new(SessionId(1), compiled.game_config, compiled.scenario_config);
    let f = frame(&s);
    assert_eq!(f.bodies.len(), 16);
    assert_eq!(f.r#match.mode, MatchMode::Skirmish);
    assert!(f.agents.is_empty() && f.research.is_none());
    assert_eq!((f.compute.agents, f.compute.research), (0, 0));
}

#[test]
fn a_funded_channel_only_needs_its_site_after_launch() {
    let mut snap = ascension_ready().snapshot();
    let run = snap.config.balance.training_tiers.get_mut(&5).unwrap();
    run.minimum_worlds = 2;
    run.required_throughput = 110;
    let mut s = GameSession::from_snapshot(snap);
    issue(&mut s, Command::StartTraining);
    relay(&mut s, 1, RelayStatus::Disconnected);
    s.advance_tick();
    let run = frame(&s).training.unwrap();
    assert_eq!(
        (run.site, run.progress_ticks, run.stalled),
        (Some(4), 1, false)
    );
}

#[test]
fn successive_raids_against_a_fortified_sequence() {
    for (levels, repeat_exposure) in [(1, false), (1, true), (3, false)] {
        let mut s = ascension_ready();
        let rival = PlayerId(2);
        s.issue_frame_command(rival, Command::Survey { target: 4 })
            .unwrap();
        s.advance_ticks(110);
        let mut snap = s.snapshot();
        let run = snap.config.balance.training_tiers.get_mut(&5).unwrap();
        run.required_ticks = 500;
        run.required_throughput = 110;
        snap.state.locations[3]
            .infrastructure
            .push(build(Kind::DefenseLattice, levels));
        let mut s = GameSession::from_snapshot(snap);
        issue(&mut s, Command::StartTraining);
        let start = s.current_tick().0;
        let mut strengths = Vec::new();
        for _ in 0..3 {
            if repeat_exposure {
                // Paired control for the historical rule: expose the same running sequence again.
                let mut snap = s.snapshot();
                snap.state.players[0]
                    .training
                    .as_mut()
                    .unwrap()
                    .exposure_used = false;
                s = GameSession::from_snapshot(snap);
            }
            s.issue_frame_command(rival, Command::Raid { target: 4 })
                .unwrap();
            let t = s
                .state()
                .transits
                .iter()
                .find(|t| t.player_id == rival && t.kind == starforge_core::TransitKind::Raid)
                .unwrap();
            strengths.push(t.force.unwrap());
            s.advance_ticks((t.eta_tick.0 - s.current_tick().0) as u32);
            if let Some(remaining) = frame(&s).bodies[3].relay.as_ref().unwrap().restore_ticks {
                s.advance_ticks(remaining);
            }
        }
        let f = frame(&s);
        let cuts = f
            .events
            .iter()
            .filter(|e| e.tick >= start && e.kind == "relay_cut")
            .count();
        println!(
            "Lattice {levels}, repeat exposure {repeat_exposure}: strengths {strengths:?}, {cuts} cuts, {} progress after {} ticks",
            f.training.unwrap().progress_ticks,
            f.tick - start
        );
        assert_eq!(
            cuts,
            if repeat_exposure {
                3
            } else {
                usize::from(levels == 1)
            }
        );
        s.advance_ticks(600);
        assert_eq!(frame(&s).r#match.outcome.unwrap().winner, Owner::You);
    }
}

#[test]
fn standard_finishes_under_continuous_ascension_site_raids() {
    let mut raids = 0;
    let mut cuts = 0;
    let mut repelled = 0;
    let mut finish = Vec::new();
    for seed in 0..12 {
        let mut snap = new_game_with_rival(
            seed,
            MatchMode::Full,
            starforge_core::config::Personality::Standard,
        )
        .unwrap()
        .snapshot();
        // A defended staging base keeps these matches exercising ascension under raids.
        snap.state.locations[0].military.forces.troops = 24;
        snap.state.players[0].treasury = Stock {
            common_materials: 100000,
            volatiles: 100000,
            rare_materials: 100000,
        };
        let mut s = GameSession::from_snapshot(snap);
        let targets: Vec<_> = s
            .state()
            .locations
            .iter()
            .filter(|b| b.controller != Some(PLAYER))
            .map(|b| b.location_id)
            .collect();
        for target in targets {
            issue(&mut s, Command::Survey { target });
        }
        // Patrol the actual announced site. Never give the defender a voluntary quiet interval.
        let mut seen_site = None;
        while s.current_tick().0 < 4800
            && s.state().victory == starforge_core::VictoryState::Ongoing
        {
            if let Some(site) = s.state().players[1]
                .training
                .as_ref()
                .and_then(|r| r.ascension_site_location_id)
                && !s
                    .state()
                    .transits
                    .iter()
                    .any(|t| t.player_id == PLAYER && t.kind == starforge_core::TransitKind::Raid)
            {
                seen_site = Some(site);
                if s.issue_frame_command(PLAYER, Command::Raid { target: site })
                    .is_ok()
                {
                    raids += 1;
                } else if !s
                    .state()
                    .transits
                    .iter()
                    .any(|t| t.player_id == PLAYER && t.kind == starforge_core::TransitKind::Survey)
                {
                    let _ = s.issue_frame_command(PLAYER, Command::Survey { target: site });
                }
            }
            s.advance_tick();
        }
        let f = frame(&s);
        assert!(seen_site.is_some(), "seed {seed}");
        assert_eq!(f.r#match.outcome.unwrap().path, "model");
        cuts += f
            .events
            .iter()
            .filter(|e| e.kind == "relay_cut" && e.actor_id == Some(PLAYER))
            .count();
        repelled += f
            .events
            .iter()
            .filter(|e| e.kind == "raid_repelled" && e.actor_id == Some(PLAYER))
            .count();
        finish.push(f.tick);
    }
    println!(
        "Standard under continuous raids: {raids} launches, {cuts} cuts, {repelled} repulses, finishes {finish:?}"
    );
}

#[test]
fn a_connected_colony_can_host_training_and_research_when_home_is_cut_off() {
    let mut snap = fixture(2).snapshot();
    snap.state.locations[0].relay_status = RelayStatus::Disconnected;
    snap.config
        .balance
        .skirmish
        .as_mut()
        .unwrap()
        .strategic_datacenter = 4;
    let mut session = GameSession::from_snapshot(snap);
    assert!(frame(&session).training_option.unwrap().enabled);
    issue(
        &mut session,
        Command::DeployAgent {
            agent: Agent::EconomicOptimizer,
        },
    );
    issue(
        &mut session,
        Command::StartResearch {
            track: Track::Inference,
            technology: None,
        },
    );
    issue(&mut session, Command::StartTraining);
    session.advance_tick();
    assert!(!frame(&session).training.unwrap().stalled);
    let mut snap = session.snapshot();
    snap.state.players[0].training = None;
    let dc = snap.state.locations[3]
        .infrastructure
        .iter_mut()
        .find(|i| i.kind == Kind::Datacenter)
        .unwrap();
    dc.wear = snap.config.balance.wear.offline;
    dc.condition = Condition::Offline;
    let mut session = GameSession::from_snapshot(snap);
    let option = frame(&session).training_option.unwrap();
    assert!(!option.enabled);
    assert!(
        option
            .blockers
            .iter()
            .any(|reason| reason.contains("level 4 connected datacenter"))
    );
    issue(
        &mut session,
        Command::CancelResearch {
            track: None,
            technology: None,
        },
    );
    assert!(
        session
            .issue_frame_command(
                PLAYER,
                Command::StartResearch {
                    track: Track::Inference,
                    technology: None
                }
            )
            .is_err()
    );
}

mod choice_effects;
