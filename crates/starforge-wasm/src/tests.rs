use super::*;
use starforge_core::{
    BuildCapacity, CommandKind, EnergyPotential, InfrastructureKind as Kind, RelayStatus,
    ResourceRichness,
    frame::{Command, Frame},
    orbit::{distance, position},
};

fn request(sim: &mut Simulator, value: Value) -> Value {
    sim.dispatch(&serde_json::to_vec(&value).unwrap())
}
fn ok(sim: &mut Simulator, value: Value) -> Value {
    let result = request(sim, value);
    assert_eq!(result["ok"], true, "{result}");
    result
}
fn frame(s: &GameSession) -> Frame {
    s.frame(PLAYER, 0).unwrap()
}
fn issue(s: &mut GameSession, c: Command) {
    s.issue_frame_command(PLAYER, c).unwrap();
}
fn upgrade(body: u32, infra: Kind) -> Command {
    Command::Upgrade { body, infra }
}
fn colony(s: &mut GameSession) {
    issue(s, Command::Survey { target: 4 });
    s.advance_ticks(5);
    issue(s, Command::Claim { target: 4 });
    s.advance_ticks(20);
}
fn ready() -> GameSession {
    let mut s = new_game(42, MatchMode::Opening).unwrap();
    colony(&mut s);
    s.advance_ticks(13);
    issue(&mut s, upgrade(4, Kind::Datacenter));
    s.advance_ticks(20);
    issue(&mut s, upgrade(4, Kind::EnergyProducer));
    s.advance_ticks(20);
    s
}

#[test]
fn nearest_three_are_viable_and_orbits_have_clearance_across_seeds() {
    let rules = parse_ruleset_document(RULESET).unwrap();
    let mut scenario = parse_scenario_document(SCENARIO).unwrap();
    for seed in 0..256 {
        scenario.seed = MatchSeed(seed);
        let compiled = compile_scenario_bundle(&rules, &scenario).unwrap();
        let bodies = compiled.scenario_config.starting_locations;
        assert!((10..=11).contains(&bodies.len()));
        assert!(compiled.scenario_config.connections.is_empty());
        let pos = |id, tick| {
            position(id, tick, bodies.len(), |i| {
                bodies.iter().find(|l| l.location_id == i)?.orbit
            })
            .unwrap()
        };
        let mut nearby: Vec<_> = bodies[1..].iter().collect();
        nearby.sort_by_key(|l| distance(pos(1, 0), pos(l.location_id, 0)));
        assert!(nearby[..3].iter().all(|l| l.hostile_remnant.is_none()));
        assert!(
            nearby[..3]
                .iter()
                .any(|l| l.energy_potential == EnergyPotential::High)
        );
        assert!(
            nearby[..3]
                .iter()
                .any(|l| l.resource_richness == ResourceRichness::Rich
                    || l.build_capacity == BuildCapacity::Expansive)
        );
        // Minimum continuous radial separation, independent of phases or period.
        for (i, a) in bodies.iter().enumerate() {
            for b in &bodies[..i] {
                let oa = a.orbit.unwrap();
                let ob = b.orbit.unwrap();
                let band = |orbit: starforge_core::orbit::Orbit| match orbit.parent {
                    None => (orbit.radius, 0),
                    Some(id) => (
                        bodies
                            .iter()
                            .find(|l| l.location_id == id)
                            .unwrap()
                            .orbit
                            .unwrap()
                            .radius,
                        orbit.radius,
                    ),
                };
                let (ra, ma) = band(oa);
                let (rb, mb) = band(ob);
                let clearance = if ra == rb {
                    ma.abs_diff(mb)
                } else {
                    ra.abs_diff(rb).saturating_sub(ma + mb)
                };
                assert!(clearance >= 36);
            }
        }
    }
}

#[test]
fn dispatch_charges_once_and_locks_intercept_and_origin_at_launch() {
    let mut s = new_game(42, MatchMode::Opening).unwrap();
    let before = frame(&s);
    let survey = before.bodies[3].survey.as_ref().unwrap();
    assert_eq!((survey.ticks, survey.origin), (4, 1));
    assert_eq!(survey.cost.common, 30);
    issue(&mut s, Command::Survey { target: 4 });
    assert_eq!(frame(&s).stockpiles.common, 730);
    assert!(
        s.issue_frame_command(PLAYER, Command::Survey { target: 4 })
            .is_err()
    );
    assert_eq!(frame(&s).stockpiles.common, 730);
    s.advance_ticks(5);
    issue(&mut s, Command::Claim { target: 4 });
    let f = frame(&s);
    assert_eq!(
        (
            f.stockpiles.common,
            f.stockpiles.volatiles,
            f.stockpiles.rare
        ),
        (450, 140, 335)
    );
    assert_eq!(
        (f.transits[0].depart_tick, f.transits[0].arrive_tick),
        (5, 20)
    );
    s.advance_ticks(20);
    let f = frame(&s);
    let target = f
        .bodies
        .iter()
        .find(|b| b.survey.as_ref().is_some_and(|o| o.origin == 4))
        .unwrap();
    let o = target.survey.as_ref().unwrap();
    let at = |id, t| {
        starforge_core::flight::motion(id, t, f.bodies.len(), |id| {
            f.bodies.iter().find(|b| b.id == id).map(|b| b.orbit)
        })
    };
    assert_eq!(
        Some(o.ticks),
        s.config()
            .balance
            .travel
            .drive(&starforge_core::TransitKind::Survey, 0)
            .unwrap()
            .ticks(at(4, 25).unwrap(), |dt| at(target.id, 25 + u64::from(dt)))
    );
    let old = before
        .bodies
        .iter()
        .find(|b| b.id == target.id)
        .unwrap()
        .survey
        .as_ref()
        .unwrap();
    assert_ne!(o.origin, old.origin);
    issue(&mut s, Command::Survey { target: target.id });
    let arrival = frame(&s).transits[0].arrive_tick;
    s.advance_ticks(1);
    assert_eq!(frame(&s).transits[0].arrive_tick, arrival);
}

#[test]
fn pooled_compute_automatic_priority_stalls_and_resumes_once() {
    let mut s = ready();
    let c = frame(&s).compute;
    assert_eq!(
        (c.energy, c.capacity, c.throughput, c.free),
        (100, 70, 70, 60)
    );
    issue(&mut s, Command::StartTraining);
    assert_eq!(frame(&s).compute.training, 60);
    s.advance_ticks(7);
    let relay = |status| CommandKind::SetRelayStatus {
        location_id: 4,
        relay_status: status,
    };
    s.issue_command_now(PLAYER, relay(RelayStatus::Disconnected))
        .unwrap();
    s.advance_ticks(10);
    let f = frame(&s);
    let run = f.training.unwrap();
    assert!(run.stalled);
    assert_eq!(run.progress_ticks, 7);
    assert_eq!(
        (
            f.compute.upkeep,
            f.compute.training,
            f.compute.free,
            f.compute.throughput
        ),
        (10, 30, 0, 40)
    );
    assert_eq!(
        f.events
            .iter()
            .filter(|e| e.kind == "training_stalled")
            .count(),
        1
    );
    s.issue_command_now(PLAYER, relay(RelayStatus::Connected))
        .unwrap();
    let f = frame(&s);
    assert!(!f.training.unwrap().stalled);
    assert_eq!(f.compute.free, 0);
    assert_eq!(
        f.opening.unwrap().current.as_deref(),
        Some("complete_training")
    );
    s.advance_ticks(run.required_ticks - run.progress_ticks);
    let f = frame(&s);
    assert_eq!(f.model.tier, 2);
    assert!(f.training_option.is_none());
    assert_eq!(
        (f.compute.upkeep, f.compute.training, f.compute.free),
        (15, 0, 55)
    );
    assert_eq!(
        f.events
            .iter()
            .filter(|e| e.kind == "training_resumed")
            .count(),
        1
    );
}

#[test]
fn economy_options_fog_and_failed_launch_agree_with_commands() {
    let mut s = new_game(42, MatchMode::Opening).unwrap();
    let f = frame(&s);
    assert_eq!(f.model.tier_name, "Foundation");
    assert_eq!(f.compute.free, 30);
    assert_eq!(
        f.opening.unwrap().current.as_deref(),
        Some("survey_a_world")
    );
    let opts = f.training_option.unwrap();
    assert_eq!(opts.blockers.len(), 2);
    assert_eq!(
        s.issue_frame_command(PLAYER, Command::StartTraining)
            .unwrap_err()
            .message,
        opts.blockers[0]
    );
    assert!(f.bodies[1..].iter().all(|b| b.intel == "obscured"
        && b.traits.is_none()
        && b.output.is_none()
        && b.infrastructure.is_none()
        && b.connected.is_none()
        && b.claim.is_none()));
    let infra = f.bodies[0].infrastructure.as_ref().unwrap();
    assert_eq!(infra.len(), 3);
    assert_eq!(infra.iter().filter(|i| i.upgrade.is_some()).count(), 3);
    let dc = infra.iter().find(|i| i.kind == "datacenter").unwrap();
    let opt = dc.upgrade.as_ref().unwrap();
    assert_eq!((opt.cost.common, opt.ticks), (480, 32));
    assert_eq!(dc.effect.as_ref().unwrap().next, 80);
    // A built Foundation installation cannot be upgraded ahead of the model.
    assert!(!opt.enabled);
    assert_eq!(
        s.issue_frame_command(PLAYER, upgrade(1, Kind::Datacenter))
            .unwrap_err()
            .code,
        "tier_required"
    );
    let f = frame(&s);
    let energy = f.bodies[0]
        .infrastructure
        .as_ref()
        .unwrap()
        .iter()
        .find(|i| i.kind == "energy_producer")
        .unwrap();
    let opt = energy.upgrade.as_ref().unwrap();
    assert!(!opt.enabled);
    assert_eq!(
        Some(
            s.issue_frame_command(PLAYER, upgrade(1, Kind::EnergyProducer))
                .unwrap_err()
                .message
        ),
        opt.reason
    );
    assert!(
        s.issue_frame_command(PLAYER, upgrade(1, Kind::ShipyardRing))
            .is_err()
    );
    let hostile = s
        .state()
        .locations
        .iter()
        .find(|l| l.hostile_remnant.is_some())
        .unwrap()
        .location_id;
    issue(&mut s, Command::Survey { target: hostile });
    s.advance_ticks(100);
    let f = frame(&s);
    let b = f.bodies.iter().find(|b| b.id == hostile).unwrap();
    assert_eq!(b.intel, "surveyed");
    assert!(b.traits.as_ref().unwrap().remnant && b.output.is_none());
    let opt = b.claim.as_ref().unwrap();
    assert!(!opt.enabled);
    assert_eq!(
        Some(
            s.issue_frame_command(PLAYER, Command::Claim { target: hostile })
                .unwrap_err()
                .message
        ),
        opt.reason
    );
    assert_eq!(f.stockpiles, frame(&s).stockpiles);
}

#[test]
fn first_wear_at_500_and_repair_resets_condition() {
    let mut s = new_game(42, MatchMode::Opening).unwrap();
    s.advance_ticks(499);
    assert!(
        frame(&s).bodies[0]
            .infrastructure
            .as_ref()
            .unwrap()
            .iter()
            .all(|i| i.repair.is_none())
    );
    s.advance_ticks(1);
    let f = frame(&s);
    assert_eq!(f.compute.throughput, 20);
    let dc = f.bodies[0]
        .infrastructure
        .as_ref()
        .unwrap()
        .iter()
        .find(|i| i.kind == "datacenter")
        .unwrap();
    assert_eq!(dc.condition.as_deref(), Some("degraded"));
    let repair = dc.repair.as_ref().unwrap();
    assert!(repair.enabled);
    issue(
        &mut s,
        Command::Repair {
            body: 1,
            infra: Kind::Datacenter,
        },
    );
    s.advance_ticks(repair.ticks);
    assert_eq!(frame(&s).compute.capacity, 40);
}

#[test]
fn solo_matches_use_the_duel_layout_and_resume_in_flight() {
    let mut sim = Simulator::default();
    assert_eq!(
        request(
            &mut sim,
            json!({"op":"new_game","mode":"opening","seed":42,"rivals":[]})
        )["code"],
        "invalid_rival"
    );
    for mode in ["skirmish", "full"] {
        ok(&mut sim, json!({"op":"new_game","mode":mode,"seed":42}));
        let duel = sim
            .session
            .as_ref()
            .unwrap()
            .scenario()
            .starting_locations
            .clone();
        assert_eq!(sim.session.as_ref().unwrap().state().players.len(), 2);
        ok(
            &mut sim,
            json!({"op":"new_game","mode":mode,"seed":42,"rival":"aggressor","rivals":[]}),
        );
        let solo = sim.session.as_ref().unwrap();
        assert_eq!(solo.scenario().player_ids, [PLAYER]);
        assert!(
            solo.config()
                .balance
                .skirmish
                .as_ref()
                .unwrap()
                .bot_players
                .is_empty()
        );
        let bodies = &solo.scenario().starting_locations;
        assert_eq!(bodies[0], duel[0]);
        assert_eq!(bodies[2..], duel[2..]);
        assert_eq!(bodies[1].orbit, duel[1].orbit);
        assert_eq!(bodies[1].territory, starforge_core::TerritoryState::Neutral);
        assert!(bodies[1].controller.is_none() && bodies[1].homeworld_of.is_none());
        assert!(bodies[1].starting_infrastructure.is_empty());
        ok(
            &mut sim,
            json!({"op":"command","command":{"type":"survey","target":2}}),
        );
        ok(&mut sim, json!({"op":"step","ticks":1}));
        let checkpoint = ok(&mut sim, json!({"op":"save"}))["snapshot"].clone();
        ok(&mut sim, json!({"op":"step","ticks":110}));
        let view = json!({"op":"frame","events_from":0});
        let expected = ok(&mut sim, view.clone());
        assert!(expected["frame"]["match"]["outcome"].is_null());
        assert_eq!(expected["frame"]["bodies"][1]["claim"]["enabled"], true);
        for command in [
            json!({"type":"raid","target":2}),
            json!({"type":"assault","target":2}),
            json!({"type":"launch_strike","origin":1,"target":2,"warheads":1,"yield":"cripple"}),
        ] {
            let preview = ok(&mut sim, json!({"op":"preview","command":command}));
            assert_eq!(preview["preview"]["enabled"], false);
            let reason = preview["preview"]["reason"].as_str().unwrap();
            assert!(!reason.is_empty() && !reason.to_lowercase().contains("rival"));
        }
        ok(&mut sim, json!({"op":"load","snapshot":checkpoint}));
        assert_eq!(ok(&mut sim, json!({"op":"save"}))["snapshot"], checkpoint);
        ok(&mut sim, json!({"op":"step","ticks":110}));
        assert_eq!(ok(&mut sim, view), expected);
    }
}

#[test]
fn version_six_openings_resume_but_retired_competitive_rules_are_refused() {
    let mut sim = Simulator::default();
    let game = ready();
    let mut opening = json!(game.snapshot());
    opening["version"] = 6.into();
    ok(
        &mut sim,
        json!({"op":"load", "snapshot":opening.to_string()}),
    );
    assert_eq!(sim.session.as_ref().unwrap().snapshot(), game.snapshot());

    for mode in [MatchMode::Skirmish, MatchMode::Full] {
        let mut old = json!(new_game(42, mode).unwrap().snapshot());
        old["version"] = 6.into();
        let war = old["config"]["balance"]["skirmish"]["war"]
            .as_object_mut()
            .unwrap();
        war.remove("solar").unwrap();
        war.insert("harvest".into(), 2.into());
        let error = request(&mut sim, json!({"op":"load", "snapshot":old.to_string()}));
        assert_eq!(error["code"], "invalid_snapshot");
        assert_eq!(
            error["message"],
            "This save is from an earlier version of the game."
        );
        assert_eq!(sim.session.as_ref().unwrap().snapshot(), game.snapshot());
    }
}

#[test]
fn all_ops_errors_and_save_load_continue_are_deterministic() {
    let mut a = Simulator::default();
    assert_eq!(request(&mut a, json!({"op":"save"}))["code"], "no_game");
    for input in [
        b"bogus".as_slice(),
        b"{",
        br#"{"op":"bad"}"#,
        br#"{"op":"step","ticks":-1}"#,
        br#"{"op":"command","command":{"type":"upgrade","body":1,"infra":"Unknown"}}"#,
    ] {
        assert_eq!(a.dispatch(input)["code"], "invalid_request");
    }
    ok(&mut a, json!({"op":"new_game","seed":42}));
    assert_eq!(
        request(&mut a, json!({"op":"step","ticks":0}))["code"],
        "invalid_ticks"
    );
    assert_eq!(
        request(&mut a, json!({"op":"load","snapshot":"broken"}))["code"],
        "invalid_snapshot"
    );
    let mut b = Simulator::default();
    ok(&mut b, json!({"op":"new_game","seed":42}));
    for sim in [&mut a, &mut b] {
        ok(
            sim,
            json!({"op":"command","command":{"type":"survey","target":4}}),
        );
        ok(sim, json!({"op":"step","ticks":2}));
    }
    assert_eq!(
        a.session.as_ref().unwrap().state_hash(),
        b.session.as_ref().unwrap().state_hash()
    );
    let snapshot = ok(&mut a, json!({"op":"save"}))["snapshot"].clone();
    ok(&mut b, json!({"op":"load","snapshot":snapshot}));
    for sim in [&mut a, &mut b] {
        ok(sim, json!({"op":"step","ticks":3}));
        ok(
            sim,
            json!({"op":"command","command":{"type":"claim","target":4}}),
        );
        ok(sim, json!({"op":"step","ticks":33}));
        ok(
            sim,
            json!({"op":"command","command":{"type":"upgrade","body":4,"infra":"datacenter"}}),
        );
        ok(sim, json!({"op":"step","ticks":20}));
        ok(
            sim,
            json!({"op":"command","command":{"type":"upgrade","body":4,"infra":"energy_producer"}}),
        );
        ok(sim, json!({"op":"step","ticks":20}));
        ok(
            sim,
            json!({"op":"command","command":{"type":"start_training"}}),
        );
    }
    let snapshot = ok(&mut b, json!({"op":"save"}))["snapshot"].clone();
    ok(&mut b, json!({"op":"load","snapshot":snapshot}));
    for sim in [&mut a, &mut b] {
        assert_eq!(ok(sim, json!({"op":"step","ticks":60}))["tick"], 138);
    }
    assert_eq!(
        ok(&mut a, json!({"op":"frame","events_from":0})),
        ok(&mut b, json!({"op":"frame","events_from":0}))
    );
    assert_eq!(
        a.session.as_ref().unwrap().state_hash(),
        b.session.as_ref().unwrap().state_hash()
    );
    assert_eq!(
        ok(&mut a, json!({"op":"save"})),
        ok(&mut b, json!({"op":"save"}))
    );
}

pub(super) const BODY_KEYS: &str = "crippled last_salvo intel_tick defence owner_id known_rival_arsenal arsenal strike interception local_stock disconnected destroyed feeds_rival_compute retooling_ticks mining forces units contest orbital_slots pacifying_ticks id name kind orbit intel is_home traits connected output infrastructure survey claim owner in_sensor_range sensor_radius site relay garrison pacify raid assault";

pub(super) fn keys(v: &Value, names: &str) {
    let mut expected: Vec<_> = names.split_whitespace().collect();
    expected.sort_unstable();
    let mut actual: Vec<_> = v.as_object().unwrap().keys().map(String::as_str).collect();
    actual.sort_unstable();
    assert_eq!(actual, expected);
}
fn wire(f: &Frame) -> Value {
    let bytes = serde_json::to_vec(f).unwrap();
    let parsed: Frame = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(&parsed, f);
    serde_json::from_slice(&bytes).unwrap()
}

#[test]
fn contract_round_trip_and_golden_keys() {
    let mut s = new_game(42, MatchMode::Opening).unwrap();
    issue(&mut s, Command::Survey { target: 4 });
    let f = wire(&frame(&s));
    keys(
        &f,
        "you players exchange incidents path agents research tick seed model stockpiles income compute training training_option bodies transits events next_event_index opening match rival",
    );
    keys(&f["model"], "tier tier_name benefits next_benefits");
    keys(&f["stockpiles"], "common volatiles rare");
    keys(&f["income"], "common volatiles rare");
    keys(
        &f["compute"],
        "energy capacity throughput limiter upkeep training agents research free",
    );
    keys(&f["opening"], "current completed finished");
    keys(
        &f["training_option"],
        "kind cost site target_tier target_name required_throughput available_throughput required_ticks required_worlds owned_worlds enabled blockers",
    );
    let b = &f["bodies"][0];
    keys(b, BODY_KEYS);
    keys(&b["orbit"], "parent radius phase_mdeg period_ticks");
    keys(
        &b["traits"],
        "yields richness energy_potential build_capacity hazard remnant",
    );
    keys(&b["output"], "energy capacity income");
    let i = &b["infrastructure"][1];
    keys(
        i,
        "orbital kind level min_level max_level condition effect upgrade repair recycle project",
    );
    keys(&i["effect"], "stat current next");
    keys(&i["upgrade"], "cost ticks enabled reason");
    keys(
        &f["bodies"][1]["survey"],
        "origin ticks cost enabled reason window",
    );
    keys(
        &f["transits"][0],
        "owner_id strike forces id kind origin destination depart_tick arrive_tick owner",
    );
    keys(
        &f["events"][0],
        "strike actor_id target_id agent transit index tick kind tone body infra text actor",
    );
    let mut s = ready();
    issue(&mut s, Command::StartTraining);
    keys(
        &wire(&frame(&s))["training"],
        "interruption kind site target_tier target_name progress_ticks required_ticks required_throughput stalled",
    );
    // Run until wear degrades the homeworld datacenter.
    let degraded = |s: &GameSession| {
        frame(s).bodies[0]
            .infrastructure
            .as_ref()
            .unwrap()
            .iter()
            .find(|i| i.kind == "datacenter")
            .unwrap()
            .repair
            .is_some()
    };
    for _ in 0..1000 {
        if degraded(&s) {
            break;
        }
        s.advance_ticks(1);
    }
    assert!(degraded(&s));
    issue(
        &mut s,
        Command::Repair {
            body: 1,
            infra: Kind::Datacenter,
        },
    );
    keys(
        &wire(&frame(&s))["bodies"][0]["infrastructure"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["kind"] == "datacenter")
            .unwrap()["project"],
        "kind remaining_ticks total_ticks",
    );
}

#[test]
fn opening_pacing_keeps_the_player_busy() {
    // No single early purchase should need more than about half a minute of
    // homeworld income, and the opening cannot end before one probe, one
    // colony and the training run have each taken their time.
    let s = new_game(42, MatchMode::Opening).unwrap();
    let balance = &s.config().balance;
    let starting = frame(&s);
    let wait =
        |cost: u32, have: u32, income: u32| cost.saturating_sub(have).div_ceil(income.max(1));
    for kind in [Kind::EnergyProducer, Kind::Datacenter] {
        let cost = balance
            .construction(&kind, BuildCapacity::Standard, false, 0, 2)
            .cost;
        assert!(
            wait(
                cost.common_materials,
                starting.stockpiles.common,
                starting.income.common
            ) <= 30
        );
        assert!(
            wait(
                cost.volatiles,
                starting.stockpiles.volatiles,
                starting.income.volatiles
            ) <= 30
        );
        assert!(
            wait(
                cost.rare_materials,
                starting.stockpiles.rare,
                starting.income.rare
            ) <= 30
        );
    }
    // A colony is affordable at the start, but two colonies would delay the datacenter.
    let claim = &balance.claim_cost;
    assert!(starting.stockpiles.common >= claim.common_materials);
    assert!(starting.stockpiles.volatiles >= claim.volatiles);
    assert!(
        starting.stockpiles.common
            < 2 * claim.common_materials
                + balance
                    .construction(&Kind::Datacenter, BuildCapacity::Standard, false, 0, 2)
                    .cost
                    .common_materials
    );
    let probe = starting.bodies[3].survey.as_ref().unwrap().ticks;
    let mut route = s.clone();
    issue(&mut route, Command::Survey { target: 4 });
    route.advance_ticks(probe);
    let colony = frame(&route).bodies[3].claim.as_ref().unwrap().ticks;
    assert_eq!(probe + colony + balance.training(2, 0).required_ticks, 79);
}

#[test]
fn contemporaneous_purchases_replay_in_dispatch_order() {
    let mut session = new_game(42, MatchMode::Opening).unwrap();
    issue(&mut session, Command::Survey { target: 5 });
    issue(&mut session, Command::Survey { target: 4 });
    let replay = GameSession::replay_from_log(
        SessionId(1),
        session.config().clone(),
        session.scenario().clone(),
        session.replay_log().clone(),
    )
    .unwrap();
    assert_eq!(session.state_hash(), replay.state_hash());
}

#[test]
fn adding_a_family_preserves_an_active_repair_through_a_save() {
    let mut session = ready();
    session.advance_ticks(1000);
    let mut snapshot = session.snapshot();
    let colony = snapshot
        .state
        .locations
        .iter_mut()
        .find(|l| l.location_id == 4)
        .unwrap();
    let generator = colony
        .infrastructure
        .iter_mut()
        .find(|i| i.kind == Kind::EnergyProducer)
        .unwrap();
    generator.wear = 2000;
    colony.infrastructure.retain(|i| i.kind != Kind::Datacenter);
    // Isolated construction is paid from local stores.
    colony.stockpiles = starforge_core::ResourceStockpiles {
        common_materials: 500,
        volatiles: 250,
        rare_materials: 100,
    };
    let mut session = GameSession::from_snapshot(snapshot);
    issue(&mut session, upgrade(4, Kind::Datacenter));
    session.advance_ticks(12);
    issue(
        &mut session,
        Command::Repair {
            body: 4,
            infra: Kind::EnergyProducer,
        },
    );
    session.advance_ticks(3);
    let mut restored = GameSession::from_snapshot_json(&session.snapshot_json().unwrap()).unwrap();
    restored.advance_ticks(3);
    session.advance_ticks(3);
    assert_eq!(restored.state_hash(), session.state_hash());
    assert_eq!(frame(&session).bodies[3].connected, Some(true));
}

#[test]
fn browser_modes_actions_and_skirmish_wire_keys() {
    let mut sim = Simulator::default();
    let start = |sim: &mut Simulator, mode| ok(sim, json!({"op":"new_game","seed":42,"mode":mode}));
    let read =
        |sim: &mut Simulator| ok(sim, json!({"op":"frame","events_from":0}))["frame"].clone();
    let order = |sim: &mut Simulator, kind, target| {
        request(
            sim,
            json!({"op":"command","command":{"type":kind,"target":target}}),
        )
    };
    start(&mut sim, "opening");
    let tutorial = read(&mut sim);
    ok(&mut sim, json!({"op":"new_game","seed":42}));
    assert_eq!(tutorial, read(&mut sim));
    assert_eq!(
        tutorial["match"],
        json!({"mode":"opening","players":1,"winning_tier":2,"outcome":null,"strikes":false})
    );
    assert_eq!(tutorial["rival"], Value::Null);
    for b in tutorial["bodies"].as_array().unwrap() {
        let owned = b["intel"] == "owned";
        assert_eq!(b["owner"], if owned { json!("you") } else { Value::Null });
        assert_eq!(b["in_sensor_range"], owned);
        for name in [
            "sensor_radius",
            "site",
            "garrison",
            "pacify",
            "raid",
            "assault",
        ] {
            assert!(b[name].is_null());
        }
        assert_eq!(
            b["relay"],
            if owned {
                json!({"status":"online","restore_ticks":null})
            } else {
                Value::Null
            }
        );
        assert!(b["survey"]["window"].is_null());
    }
    assert_eq!(order(&mut sim, "pacify", 4)["ok"], false);
    for mode in ["opening", "skirmish"] {
        start(&mut sim, mode);
        for kind in ["raid", "assault"] {
            let error = order(&mut sim, kind, 2);
            assert_eq!(error["ok"], false);
            assert_eq!(
                error["code"],
                if mode == "opening" {
                    "conflict_unavailable"
                } else if kind == "assault" {
                    "location_not_surveyed"
                } else {
                    "tier_required"
                }
            );
        }
    }
    assert_eq!(
        request(&mut sim, json!({"op":"new_game","seed":42,"mode":"bad"}))["ok"],
        false
    );
    let initial = read(&mut sim);
    keys(
        &initial,
        "you players exchange incidents path agents research tick seed model stockpiles income compute training training_option bodies transits events next_event_index opening match rival",
    );
    assert!(initial["opening"].is_null());
    keys(
        &initial["match"],
        "players mode winning_tier outcome strikes",
    );
    keys(
        &initial["rival"],
        "id personality name model worlds home training",
    );
    keys(&initial["bodies"][0], BODY_KEYS);
    keys(&initial["bodies"][0]["relay"], "status restore_ticks");
    let array = sim
        .session
        .as_ref()
        .unwrap()
        .state()
        .locations
        .iter()
        .find(|l| l.site == Some(starforge_core::config::SingularSite::DormantArray))
        .unwrap()
        .location_id;
    assert_eq!(order(&mut sim, "survey", array)["ok"], true);
    ok(&mut sim, json!({"op":"step","ticks":100}));
    let f = read(&mut sim);
    let b = &f["bodies"][(array - 1) as usize];
    keys(&b["site"], "kind output_pct description");
    keys(&b["pacify"], "origin ticks cost enabled reason window");
    assert_eq!(b["claim"]["enabled"], false);
    assert!(
        b["claim"]["reason"]
            .as_str()
            .unwrap()
            .contains("pacification")
    );
    assert_eq!(order(&mut sim, "pacify", array)["ok"], true);
    let f = read(&mut sim);
    let t = f["transits"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["kind"] == "pacify")
        .unwrap();
    keys(
        t,
        "owner_id strike forces id kind owner origin destination depart_tick arrive_tick",
    );
    assert_eq!(t["owner"], "you");
    assert!(
        f["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "pacify_launched" && e["actor"] == "you")
    );
    ok(&mut sim, json!({"op":"step","ticks":90}));
    let f = read(&mut sim);
    let mut run_frame = f.clone();
    while run_frame["rival"]["training"].is_null() {
        assert!(run_frame["tick"].as_u64().unwrap() < 500);
        ok(&mut sim, json!({"op":"step","ticks":6}));
        run_frame = read(&mut sim);
    }
    keys(
        &run_frame["rival"]["training"],
        "interruption kind site target_name target_tier progress_ticks required_ticks stalled",
    );
    assert!(
        f["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "pacify_arrived")
    );
    // A fast flyby seldom saves three ticks. Check a crewed transfer
    // to the inner belt and launch at the recommended departure instead.
    start(&mut sim, "skirmish");
    assert_eq!(order(&mut sim, "survey", 8)["ok"], true);
    ok(&mut sim, json!({"op":"step","ticks":16}));
    let f = read(&mut sim);
    let window = &f["bodies"][7]["claim"]["window"];
    keys(window, "best_ticks wait_ticks");
    ok(&mut sim, json!({"op":"step","ticks":window["wait_ticks"]}));
    let f = read(&mut sim);
    assert_eq!(f["bodies"][7]["claim"]["ticks"], window["best_ticks"]);
    assert_eq!(wire(&frame(sim.session.as_ref().unwrap())), f);
}

#[test]
fn skirmish_dispatch_save_load_and_terminal_step_match_uninterrupted_run() {
    let mut live = Simulator::default();
    ok(
        &mut live,
        json!({"op":"new_game","seed":17,"mode":"skirmish"}),
    );
    ok(
        &mut live,
        json!({"op":"command","command":{"type":"survey","target":3}}),
    );
    ok(&mut live, json!({"op":"step","ticks":157}));
    let snapshot = ok(&mut live, json!({"op":"save"}))["snapshot"].clone();
    let mut restored = Simulator::default();
    ok(&mut restored, json!({"op":"load","snapshot":snapshot}));
    for ticks in [29, 125, 307, 1800, 1800] {
        for sim in [&mut live, &mut restored] {
            ok(sim, json!({"op":"step","ticks":ticks}));
        }
        assert_eq!(
            live.session.as_ref().unwrap().state_hash(),
            restored.session.as_ref().unwrap().state_hash()
        );
        assert_eq!(
            ok(&mut live, json!({"op":"frame","events_from":0})),
            ok(&mut restored, json!({"op":"frame","events_from":0}))
        );
    }
    let f = wire(&frame(live.session.as_ref().unwrap()));
    keys(&f["match"]["outcome"], "worlds winner_id winner path tick");
    assert_eq!(
        f["match"]["outcome"],
        json!({"winner":"rival","winner_id":2,"path":"model","tick":f["tick"],"worlds":[{"id":1,"worlds":1},{"id":2,"worlds":f["rival"]["worlds"]}]})
    );
    assert!(
        f["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "match_lost" && e["actor"] == "rival")
    );
    assert_eq!(
        ok(&mut live, json!({"op":"step","ticks":100}))["tick"],
        f["tick"]
    );
}

#[test]
fn explicit_opening_keeps_stepping_after_analytical_with_neutral_fields() {
    let mut session = ready();
    issue(&mut session, Command::StartTraining);
    session.advance_ticks(59);
    assert_eq!(frame(&session).model.tier, 1);
    session.advance_tick();
    let f = frame(&session);
    assert_eq!(f.tick, 138);
    assert!(f.opening.unwrap().finished && f.r#match.outcome.is_none());
    assert!(f.events.iter().all(|e| e.actor.is_none()));
    session.advance_tick();
    assert_eq!(frame(&session).tick, 139);
    // The launch that led to this colony carries the same neutral opening fields.
    let mut start = new_game(42, MatchMode::Opening).unwrap();
    issue(&mut start, Command::Survey { target: 4 });
    let f = frame(&start);
    assert_eq!(f.transits[0].owner, starforge_core::frame::Owner::You);
    assert!(
        f.bodies
            .iter()
            .filter_map(|b| b.survey.as_ref())
            .all(|o| o.window.is_none())
    );
}

#[test]
fn native_dispatch_offers_and_launches_surveyed_combat_options() {
    let mut sim = Simulator::default();
    ok(
        &mut sim,
        json!({"op":"new_game","seed":42,"mode":"skirmish"}),
    );
    let mut snap = sim.session.as_ref().unwrap().snapshot();
    snap.state.players[0].model_tier = 2;
    snap.state.locations[0].military.forces = starforge_core::war::Forces {
        ships: 3,
        troops: 4,
    };
    snap.state.locations[0].stockpiles = starforge_core::ResourceStockpiles {
        common_materials: 100_000,
        volatiles: 10_000,
        rare_materials: 10_000,
    };
    ok(
        &mut sim,
        json!({"op":"load","snapshot":snap.to_json().unwrap()}),
    );
    for cmd in [
        json!({"type":"upgrade","body":1,"infra":"military_works"}),
        json!({"type":"survey","target":5}),
        json!({"type":"survey","target":2}),
    ] {
        ok(&mut sim, json!({"op":"command","command":cmd}));
    }
    ok(&mut sim, json!({"op":"step","ticks":100}));
    let read =
        |sim: &mut Simulator| ok(sim, json!({"op":"frame","events_from":0}))["frame"].clone();
    let f = read(&mut sim);
    assert!(f["bodies"][1]["raid"].is_object());
    // Refresh the survey now that the rival colony has landed.
    let eta = f["bodies"][4]["survey"]["ticks"].as_u64().unwrap();
    ok(
        &mut sim,
        json!({"op":"command","command":{"type":"survey","target":5}}),
    );
    ok(&mut sim, json!({"op":"step","ticks":eta}));
    let f = read(&mut sim);
    let colony = &f["bodies"][4];
    assert_eq!(colony["owner"], "rival");
    keys(
        &colony["raid"],
        "cost origin ticks enabled reason window strength defence cut_ticks",
    );
    keys(
        &colony["assault"],
        "cost origin ticks enabled reason window strength defence forecast forces",
    );
    assert!(colony["assault"]["strength"].as_u64() > colony["assault"]["defence"].as_u64());
    for kind in ["raid", "assault"] {
        if kind == "assault" {
            // Give the raid a head start or the fleet captures the colony first.
            let lead = colony["raid"]["ticks"]
                .as_u64()
                .unwrap()
                .saturating_sub(colony["assault"]["ticks"].as_u64().unwrap())
                + 5;
            ok(&mut sim, json!({"op":"step","ticks":lead}));
        }
        ok(
            &mut sim,
            json!({"op":"command","command":{"type":kind,"target":5}}),
        );
        let f = read(&mut sim);
        assert_eq!(f["bodies"][4][kind]["enabled"], false);
        assert!(f["bodies"][4][kind]["reason"].is_string());
        let craft = f["transits"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["kind"] == if kind == "assault" { "fleet" } else { kind })
            .unwrap();
        keys(
            craft,
            "owner_id strike forces id kind owner origin destination depart_tick arrive_tick",
        );
    }
    let s = ok(&mut sim, json!({"op":"save"}))["snapshot"].clone();
    let mut restored = Simulator::default();
    ok(&mut restored, json!({"op":"load","snapshot":s}));
    for step in [100, 45, 100] {
        for game in [&mut sim, &mut restored] {
            ok(game, json!({"op":"step","ticks":step}));
        }
        assert_eq!(read(&mut sim), read(&mut restored));
    }
    for kind in [
        "raid_launched",
        "raid_arrived",
        "relay_cut",
        "fleet_launched",
        "fleet_arrived",
        "landing_won",
        "world_captured",
    ] {
        assert!(
            read(&mut sim)["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["kind"] == kind),
            "{kind}"
        );
    }
}

#[test]
fn guide_catalog_has_resolvable_dependencies_and_mode_specific_live_quotes() {
    use std::collections::BTreeSet;
    let mut sim = Simulator::default();
    for mode in [MatchMode::Full, MatchMode::Skirmish, MatchMode::Opening] {
        let rules = &ok(&mut sim, json!({"op":"rules","mode":mode}))["rules"];
        let game = new_game(42, mode).unwrap();
        let live = game.frame(PLAYER, 0).unwrap();
        let nodes = rules["unlocks"].as_array().unwrap();
        let ids: BTreeSet<_> = nodes.iter().map(|n| n["id"].as_str().unwrap()).collect();
        assert_eq!(ids.len(), nodes.len());
        for node in nodes {
            for parent in node["requires"].as_array().unwrap() {
                assert!(ids.contains(parent.as_str().unwrap()), "{node}");
            }
        }
        assert_eq!(
            rules["tiers"].as_array().unwrap().len(),
            usize::from(live.r#match.winning_tier)
        );
        assert_eq!(rules["tick_seconds"], 1);
        for (tier, minutes) in rules["tiers"]
            .as_array()
            .unwrap()
            .iter()
            .skip(1)
            .zip([1, 2, 3, 5])
        {
            assert_eq!(tier["training"]["ticks"], minutes * 60);
        }
        assert_eq!(rules["strike"].is_object(), live.r#match.strikes);
        let quote = &rules["tiers"][1]["training"];
        let training = live.training_option.unwrap();
        assert_eq!(quote["cost"], json!(training.cost));
        assert_eq!(quote["ticks"], training.required_ticks);
        assert_eq!(quote["throughput"], training.required_throughput);
        let bal = &game.config().balance;
        for row in nodes.iter().filter(|n| n["kind"] == "installation") {
            let kind = bal
                .buildable
                .as_ref()
                .unwrap()
                .iter()
                .find(|k| row["id"] == <&str>::from(*k))
                .unwrap();
            for q in row["levels"].as_array().unwrap() {
                let live = bal.construction(
                    kind,
                    BuildCapacity::Standard,
                    false,
                    0,
                    q["level"].as_u64().unwrap() as u8,
                );
                assert_eq!(
                    q["cost"],
                    json!(starforge_core::frame::Resources::from(&live.cost))
                );
                assert_eq!(q["ticks"], live.duration_ticks);
            }
        }
        assert!(sim.session.is_none());
    }
}

#[test]
fn guide_queries_preserve_the_current_save_and_reject_impossible_inputs() {
    let mut sim = Simulator {
        session: Some(ready()),
    };
    let before = ok(&mut sim, json!({"op":"save"}));
    let strike = json!({"op":"forecast_strike","mode":"full","warheads":1,"yield":"cripple","world":{"ships":0,"lattice":0,"ground_site":0,"blockaded":false}});
    let battle = json!({"op":"forecast_battle","mode":"full","attacker":{"ships":1,"troops":1,"military":0,"stance":"steady"},"world":{"ships":1,"troops":1,"military":0,"stance":"press","lattice":0,"ground_site":0,"cut_off":false}});
    for q in [
        strike.clone(),
        battle.clone(),
        json!({"op":"rules","mode":"skirmish"}),
    ] {
        ok(&mut sim, q);
        assert_eq!(ok(&mut sim, json!({"op":"save"})), before);
    }
    for (q, path, val) in [
        (&strike, "/warheads", json!(0)),
        (&strike, "/warheads", json!(17)),
        (&strike, "/world/ships", json!(u32::MAX)),
        (&strike, "/world/lattice", json!(1)),
        (&strike, "/world/lattice", json!(5)),
        (&strike, "/mode", json!("skirmish")),
        (&battle, "/mode", json!("opening")),
        (&battle, "/attacker/ships", json!(0)),
        (&battle, "/attacker/troops", json!(-5)),
        (&battle, "/world/ships", json!(3.2)),
        (&battle, "/world/lattice", json!(1)),
        (&battle, "/world/ground_site", json!(5)),
        (&battle, "/world/stance", json!("unknown")),
        (&battle, "/attacker/military", json!(1)),
    ] {
        let mut q = q.clone();
        *q.pointer_mut(path).unwrap() = val;
        let r = request(&mut sim, q);
        assert_eq!(r["ok"], false);
        assert!(r["code"].is_string() && r["message"].as_str().unwrap().ends_with('.'));
    }
    let mut q = battle;
    q["attacker"]["coordinator_tier"] = json!(1);
    assert_eq!(request(&mut sim, q)["ok"], false);
    assert_eq!(ok(&mut sim, json!({"op":"save"})), before);
}
