use super::*;
use serde_json::{Value, json};
use starforge_core::{
    CommandKind, InfrastructureCondition as Condition, InfrastructureKind as K,
    InfrastructureState, RelayStatus, ResearchBranch, ResourceStockpiles as Stock, TerritoryState,
    TickId,
    escalation::{IncidentState, StrikeYield as Yield},
    frame::{Frame, Owner},
    mind::{AgentKind, Track},
    war::{Forces, Siege, UnitKind},
};
const RIVAL: PlayerId = PlayerId(2);
fn installation(kind: K, tier: u8) -> InfrastructureState {
    InfrastructureState {
        kind,
        tier,
        wear: 0,
        condition: Condition::Operational,
    }
}
fn scene() -> GameSession {
    let mut s = new_game(11, MatchMode::Full).unwrap().snapshot();
    let rules = s.config.balance.skirmish.as_mut().unwrap();
    rules.bot_players.clear();
    rules.sensor_radius = 4000;
    for p in &mut s.state.players {
        p.model_tier = 4;
        for id in [1, 2, 3, 5] {
            p.visibility.mark_surveyed(id)
        }
    }
    for (i, id) in [(0, PLAYER), (1, RIVAL), (2, PLAYER), (4, RIVAL)] {
        let l = &mut s.state.locations[i];
        l.controller = Some(id);
        l.territory = TerritoryState::Owned;
        l.relay_status = RelayStatus::Connected;
        l.infrastructure = vec![
            installation(K::RelayUplink, 1),
            installation(K::CommandNexus, 1),
            installation(K::Datacenter, 4),
            installation(K::EnergyProducer, 4),
            installation(K::MiningSite, 2),
        ];
        l.stockpiles = Stock {
            common_materials: 5000,
            volatiles: 4000,
            rare_materials: 5000,
        };
    }
    GameSession::from_snapshot(s)
}
fn armed() -> GameSession {
    let mut s = scene().snapshot();
    s.state.players[0]
        .research
        .set_level(ResearchBranch::Technology(Track::StrategicOrdnance), 2);
    s.state.locations[0]
        .infrastructure
        .push(installation(K::StrategicArsenal, 2));
    s.state.locations[0].friction.warheads = 8;
    GameSession::from_snapshot(s)
}
fn f(s: &GameSession, p: PlayerId) -> Frame {
    s.frame(p, 0).unwrap()
}
fn shoot(n: u32, y: Yield) -> Command {
    Command::LaunchStrike {
        origin: 1,
        target: 2,
        warheads: n,
        r#yield: y,
    }
}
fn order(s: &mut GameSession, p: PlayerId, c: Command) {
    s.issue_frame_command(p, c).unwrap()
}
fn request(sim: &mut Simulator, c: Value) -> Value {
    sim.dispatch(&serde_json::to_vec(&c).unwrap())
}
fn same(s: &GameSession, steps: u32) {
    let mut a = s.clone();
    let mut b = GameSession::from_snapshot_json(&a.snapshot_json().unwrap()).unwrap();
    for ticks in [0, 1, steps] {
        a.advance_ticks(ticks);
        b.advance_ticks(ticks);
        assert_eq!(a.state(), b.state());
        for p in [PLAYER, RIVAL] {
            assert_eq!(f(&a, p), f(&b, p))
        }
    }
}

#[test]
fn every_mode_serializes_the_additions_and_dispatches_the_new_orders() {
    use super::tests::keys;
    let orders = [
        json!({"type":"build_warhead","body":1}),
        json!({"type":"cancel_warhead","body":1}),
        json!({"type":"launch_strike","origin":1,"target":2,"yield":"destroy","warheads":2}),
        json!({"type":"set_overdrive","body":1,"on":true}),
        json!({"type":"respond_incident","incident":1,"response":"continue"}),
    ];
    for mode in ["opening", "skirmish", "full"] {
        let mut sim = Simulator::default();
        assert_eq!(
            request(&mut sim, json!({"op":"new_game","mode":mode,"seed":11}))["ok"],
            true
        );
        let fr = request(&mut sim, json!({"op":"frame","events_from":0}));
        let b = &fr["frame"]["bodies"][0];
        for k in [
            "arsenal",
            "strike",
            "interception",
            "local_stock",
            "disconnected",
            "destroyed",
            "feeds_rival_compute",
            "overdrive",
            "known_rival_arsenal",
        ] {
            assert!(b.get(k).is_some(), "{mode} {k}")
        }
        assert_eq!(fr["frame"]["incidents"], json!([]));
        assert_eq!(b["destroyed"], false);
        if mode == "opening" {
            assert!(b["overdrive"].is_null())
        } else {
            keys(&b["overdrive"], "on enabled reason effect")
        }
        for c in &orders {
            let quote = request(&mut sim, json!({"op":"preview","command":c}));
            let q = &quote["preview"];
            assert!(q.is_object(), "{quote}");
            let issued = request(&mut sim, json!({"op":"command","command":c}));
            assert_eq!(issued["ok"], q["enabled"]);
            if issued["ok"] == false {
                assert_eq!(issued["message"], q["reason"])
            }
        }
    }
    let mut sim = Simulator {
        session: Some(armed()),
    };
    let fr = request(&mut sim, json!({"op":"frame","events_from":0}));
    let b = &fr["frame"]["bodies"];
    keys(&b[0]["arsenal"], "warheads capacity build remaining_ticks");
    keys(&b[1]["strike"], "cripple destroy");
    keys(
        &b[1]["strike"]["destroy"],
        "origin ticks warheads_needed warheads_available effect enabled reason stale",
    );
    let q = request(&mut sim, json!({"op":"preview","command":orders[2]}));
    keys(
        &q["preview"]["forecast"],
        "launched intercepted landing effect stale",
    );
    assert_eq!(
        request(&mut sim, json!({"op":"command","command":orders[2]}))["ok"],
        true
    );
    let fr = request(&mut sim, json!({"op":"frame","events_from":0}));
    keys(&fr["frame"]["transits"][0]["strike"], "yield warheads");
}
#[test]
fn ordnance_prerequisites_queue_cancellation_capacity_and_payment() {
    let mut s = scene();
    let build = Command::Upgrade {
        body: 1,
        infra: K::StrategicArsenal,
    };
    assert!(!s.preview(PLAYER, build.clone()).unwrap().enabled);
    let mut snap = s.snapshot();
    snap.state.players[0].model_tier = 2;
    s = GameSession::from_snapshot(snap);
    let research = Command::StartResearch {
        track: Track::StrategicOrdnance,
    };
    assert!(!s.preview(PLAYER, research.clone()).unwrap().enabled);
    let mut g = scene();
    order(&mut g, PLAYER, research);
    g.advance_ticks(75);
    assert!(
        !g.preview(
            PLAYER,
            Command::Upgrade {
                body: 4,
                infra: K::StrategicArsenal
            }
        )
        .unwrap()
        .enabled
    );
    order(&mut g, PLAYER, build);
    g.advance_ticks(60);
    let b = Command::BuildWarhead { body: 1 };
    let before = f(&g, PLAYER);
    order(&mut g, PLAYER, b.clone());
    let next = f(&g, PLAYER);
    assert_eq!(before.stockpiles.rare - next.stockpiles.rare, 440);
    assert!(!g.preview(PLAYER, b.clone()).unwrap().enabled);
    order(&mut g, PLAYER, Command::CancelWarhead { body: 1 });
    assert_eq!(f(&g, PLAYER).stockpiles, next.stockpiles);
    for n in 1..=4 {
        order(&mut g, PLAYER, b.clone());
        g.advance_ticks(89);
        assert_eq!(
            f(&g, PLAYER).bodies[0].arsenal.as_ref().unwrap().warheads,
            n - 1
        );
        g.advance_tick();
    }
    assert!(!g.preview(PLAYER, b).unwrap().enabled);
    assert!(!g.preview(PLAYER, shoot(2, Yield::Destroy)).unwrap().enabled);
    assert!(!g.preview(PLAYER, shoot(0, Yield::Cripple)).unwrap().enabled);
    assert!(!g.preview(PLAYER, shoot(5, Yield::Cripple)).unwrap().enabled);
}
#[test]
fn launch_is_public_stock_is_private_and_a_stale_survey_can_be_wrong() {
    let mut s = armed().snapshot();
    s.config.balance.skirmish.as_mut().unwrap().sensor_radius = 1;
    s.state.players[0]
        .visibility
        .surveyed_location_ids
        .retain(|id| *id != 2);
    s.state.locations[1].military.forces.ships = 4;
    let mut g = GameSession::from_snapshot(s);
    order(&mut g, PLAYER, Command::Survey { target: 2 });
    g.advance_ticks(110);
    let old = f(&g, PLAYER);
    assert_eq!(old.bodies[1].interception, Some(2));
    assert!(!old.bodies[1].in_sensor_range);
    let c = shoot(3, Yield::Cripple);
    let q = serde_json::to_value(g.preview(PLAYER, c.clone()).unwrap()).unwrap();
    assert_eq!(q["forecast"]["stale"], true);
    assert_eq!(q["forecast"]["landing"], 1);
    order(&mut g, PLAYER, c);
    let enemy = f(&g, RIVAL);
    assert!(enemy.bodies[0].arsenal.is_none());
    let t = enemy.transits.iter().find(|t| t.kind == "strike").unwrap();
    assert_eq!(
        (t.owner, t.destination, t.strike.unwrap().warheads),
        (Owner::Rival, 2, 3)
    );
    assert!(
        enemy
            .events
            .iter()
            .any(|e| e.kind == "rival_strike_launched" && e.transit == Some(t.id))
    );
    order(
        &mut g,
        RIVAL,
        Command::Upgrade {
            body: 2,
            infra: K::DefenseLattice,
        },
    );
    g.advance_ticks(60);
    assert_eq!(f(&g, PLAYER).bodies[1].interception, Some(2));
    assert_eq!(f(&g, RIVAL).bodies[1].interception, Some(3));
    same(&g, 220);
    g.advance_ticks(220);
    assert!(
        f(&g, PLAYER)
            .events
            .iter()
            .any(|e| e.kind == "strike_intercepted")
    );
    assert!(g.state().locations[1].working_level(K::Datacenter) > 0);
}
#[test]
fn arrival_matches_forecast_and_destruction_erases_the_siege_and_starts_collapse() {
    for (n, y, destroyed) in [
        (3, Yield::Cripple, false),
        (3, Yield::Destroy, false),
        (4, Yield::Destroy, true),
    ] {
        let mut s = armed().snapshot();
        let l = &mut s.state.locations[1];
        l.infrastructure.push(installation(K::GroundDefenseSite, 1));
        l.military.forces = Forces {
            ships: 2,
            troops: 4,
        };
        l.military.siege = Some(Siege {
            hold_ticks: None,
            attacker: PLAYER,
            forces: Forces {
                ships: 1,
                troops: 0,
            },
            capture_at: None,
        });
        let mut g = GameSession::from_snapshot(s);
        let c = shoot(n, y);
        let q = serde_json::to_value(g.preview(PLAYER, c.clone()).unwrap()).unwrap();
        assert_eq!(q["forecast"]["intercepted"], 2);
        assert_eq!(q["forecast"]["landing"], n - 2);
        order(&mut g, PLAYER, c);
        g.advance_ticks(q["ticks"].as_u64().unwrap() as u32);
        let l = &g.state().locations[1];
        let fr = f(&g, RIVAL);
        if destroyed {
            assert!(
                l.infrastructure.is_empty() && l.military.siege.is_none() && l.stockpiles.is_zero()
            );
            assert!(fr.bodies[1].destroyed && fr.collapse.is_some());
            assert_eq!(l.controller, None);
            for c in [
                Command::Claim { target: 2 },
                Command::Upgrade {
                    body: 2,
                    infra: K::MiningSite,
                },
            ] {
                assert!(!g.preview(RIVAL, c).unwrap().enabled)
            }
            order(&mut g, RIVAL, Command::RelocateCapital { body: 5 });
            g.advance_ticks(88);
            assert!(f(&g, RIVAL).collapse.is_none());
            assert!(g.state().locations[1].stockpiles.is_zero());
        } else {
            assert!(
                l.infrastructure
                    .iter()
                    .all(|i| i.kind == K::RelayUplink || i.condition == Condition::Offline)
            );
            assert_eq!(
                l.military.forces,
                Forces {
                    ships: 1,
                    troops: 2
                }
            );
            assert_eq!(fr.bodies[1].output.as_ref().unwrap().income.common, 0);
            order(
                &mut g,
                RIVAL,
                Command::Repair {
                    body: 2,
                    infra: K::EnergyProducer,
                },
            );
            g.advance_ticks(50);
            assert!(g.state().locations[1].working_level(K::EnergyProducer) > 0);
        }
    }
}

#[test]
fn isolated_world_pays_locally_delivers_once_and_changes_hands_with_its_stock() {
    let mut s = scene().snapshot();
    let l = &mut s.state.locations[0];
    l.infrastructure.push(installation(K::MilitaryWorks, 2));
    l.military.siege = Some(Siege {
        hold_ticks: None,
        attacker: RIVAL,
        forces: Forces {
            ships: 2,
            troops: 2,
        },
        capture_at: None,
    });
    l.stockpiles = Stock {
        common_materials: 60,
        volatiles: 100,
        rare_materials: 300,
    };
    let mut g = GameSession::from_snapshot(s);
    g.advance_tick();
    let c = Command::BuildUnit {
        body: 1,
        unit: UnitKind::GroundForce,
        count: 1,
    };
    assert!(!g.preview(PLAYER, c.clone()).unwrap().enabled);
    assert!(f(&g, RIVAL).bodies[0].local_stock.is_none());
    g.advance_ticks(20);
    let before = f(&g, PLAYER);
    let local = before.bodies[0].local_stock.as_ref().unwrap();
    order(&mut g, PLAYER, c);
    let after = f(&g, PLAYER);
    assert_eq!(before.stockpiles, after.stockpiles);
    assert_eq!(
        after.bodies[0].local_stock.as_ref().unwrap().common + 85,
        local.common
    );
    g.advance_ticks(19);
    assert_eq!(g.state().locations[0].military.forces.troops, 1);
    let mut capture = g.snapshot();
    capture.state.locations[0]
        .military
        .siege
        .as_mut()
        .unwrap()
        .capture_at = Some(TickId(g.current_tick().0 + 1));
    let mut captured = GameSession::from_snapshot(capture);
    captured.advance_tick();
    assert_eq!(captured.state().locations[0].controller, Some(RIVAL));
    assert!(
        captured.state().players[1].treasury.common_materials
            >= g.state().players[1].treasury.common_materials
                + g.state().locations[0].stockpiles.common_materials
    );
    order(
        &mut g,
        RIVAL,
        Command::SendFleet {
            origin: 1,
            target: 2,
            ships: 2,
            troops: 2,
        },
    );
    let back = f(&g, PLAYER);
    assert!(!back.bodies[0].disconnected && back.bodies[0].local_stock.is_none());
    assert_eq!(
        back.events
            .iter()
            .filter(|e| e.kind == "local_stock_delivered")
            .count(),
        1
    );
    assert_eq!(
        back.stockpiles.common,
        g.state().players[0].treasury.common_materials
    );
    let mut snap = g.snapshot();
    snap.state.locations[0].relay_status = RelayStatus::Disconnected;
    let recut = GameSession::from_snapshot(snap);
    assert_eq!(
        f(&recut, PLAYER).bodies[0]
            .local_stock
            .as_ref()
            .unwrap()
            .common,
        0
    );
    assert_eq!(f(&recut, PLAYER).stockpiles.common, back.stockpiles.common);
}
#[test]
fn overdrive_scales_output_and_wear_and_seeded_faults_survive_save() {
    let mut g = armed();
    let mut normal = g.clone();
    order(&mut g, PLAYER, Command::SetOverdrive { body: 1, on: true });
    let b = f(&g, PLAYER).bodies.remove(0).output.unwrap();
    let base = f(&normal, PLAYER).bodies.remove(0).output.unwrap();
    assert_eq!(
        (b.energy, b.capacity),
        (base.energy * 125 / 100, base.capacity * 125 / 100)
    );
    normal.advance_ticks(10);
    g.advance_ticks(10);
    let wear = |g: &GameSession| {
        g.state().locations[0]
            .infrastructure
            .iter()
            .find(|i| i.kind == K::Datacenter)
            .unwrap()
            .wear
    };
    assert_eq!(wear(&g), 3 * wear(&normal));
    let mut twin = g.clone();
    loop {
        assert!(g.current_tick().0 < 1500);
        g.advance_tick();
        twin.advance_tick();
        if !f(&g, PLAYER).incidents.is_empty() {
            break;
        }
    }
    assert_eq!(g.state(), twin.state());
    let i = f(&g, PLAYER).incidents.remove(0);
    assert!(i.text.contains("overdrive"));
    assert_eq!(i.remaining_ticks, 24);
    let mut snap = g.snapshot();
    let l = &mut snap.state.locations[2];
    l.relay_status = RelayStatus::Disconnected;
    l.stockpiles.rare_materials = 17;
    let mut g = GameSession::from_snapshot(snap);
    order(&mut g, PLAYER, shoot(1, Yield::Cripple));
    assert_eq!(
        f(&g, PLAYER).bodies[2].local_stock.as_ref().unwrap().rare,
        17
    );
    same(&g, 250);
    g.advance_ticks(24);
    assert!(
        f(&g, PLAYER)
            .events
            .iter()
            .any(|e| e.kind == "incident_defaulted")
    );
}
#[test]
fn every_fault_has_a_costed_response_and_a_bounded_default_and_obeys_agent_scope() {
    use super::tests::keys;
    for (index, k) in [
        K::EnergyProducer,
        K::Datacenter,
        K::MiningSite,
        K::RelayUplink,
    ]
    .into_iter()
    .enumerate()
    {
        let mut s = scene().snapshot();
        s.state.locations[0].friction.incident = Some(IncidentState {
            id: 1,
            family: k.clone(),
            cause: "Combat damage".into(),
            opened: 0,
            deadline: 24,
            cascade: true,
        });
        s.state.last_incident = 1;
        let g = GameSession::from_snapshot(s);
        let i = &f(&g, PLAYER).incidents[0];
        let val = serde_json::to_value(i).unwrap();
        keys(
            &val,
            "agent_response_ticks id kind body infra title text remaining_ticks responses default_response agent_note",
        );
        keys(
            &val["responses"][0],
            "outage_ticks id label effect cost enabled reason",
        );
        assert_eq!(
            i.kind,
            [
                "reactor_fault",
                "cooling_failure",
                "mine_collapse",
                "relay_drift"
            ][index]
        );
        assert!(f(&g, RIVAL).incidents.is_empty());
        for (r, n) in [("shutdown", 8), ("continue", 36)] {
            let mut g = g.clone();
            let stock = f(&g, PLAYER).stockpiles;
            let c = Command::RespondIncident {
                incident: 1,
                response: r.into(),
            };
            let q = g.preview(PLAYER, c.clone()).unwrap();
            order(&mut g, PLAYER, c);
            assert_eq!(
                f(&g, PLAYER).stockpiles.rare
                    + f(&g, PLAYER).bodies[0]
                        .local_stock
                        .as_ref()
                        .map_or(0, |s| s.rare)
                    + q.cost.rare,
                stock.rare
            );
            assert_eq!(g.state().locations[0].friction.outage, Some((k.clone(), n)));
            g.advance_ticks(n);
            assert!(g.state().locations[0].friction.outage.is_none());
        }
        let mut auto = g.clone();
        order(
            &mut auto,
            PLAYER,
            Command::DeployAgent {
                agent: AgentKind::MaintenanceOverseer,
            },
        );
        assert!(f(&auto, PLAYER).incidents[0].agent_note.is_some());
        let mut isolated = auto.clone();
        isolated
            .issue_command_now(
                PLAYER,
                CommandKind::SetRelayStatus {
                    location_id: 1,
                    relay_status: RelayStatus::Disconnected,
                },
            )
            .unwrap();
        isolated.advance_ticks(4);
        assert!(f(&isolated, PLAYER).incidents[0].agent_note.is_none());
        auto.advance_ticks(4);
        let a = f(&auto, PLAYER);
        assert!(a.incidents.is_empty());
        assert_eq!(auto.state().locations[0].friction.outage, Some((k, 8)));
        assert!(a.events.iter().any(|e|e.kind=="agent_acted" && e.agent==Some(AgentKind::MaintenanceOverseer)));
    }
}

#[test]
fn uninvolved_observer_sees_the_warning_without_gaining_a_survey() {
    let mut snap = armed().snapshot();
    let observer = PlayerId(3);
    snap.state
        .players
        .push(starforge_core::PlayerState::new(observer));
    let mut g = GameSession::from_snapshot(snap);
    let before = f(&g, observer);
    assert!(before.bodies[1].interception.is_none());
    order(&mut g, PLAYER, shoot(2, Yield::Destroy));
    let public = f(&g, observer);
    let flight = public.transits.iter().find(|t| t.kind == "strike").unwrap();
    assert_eq!(
        (flight.destination, flight.strike.unwrap().r#yield),
        (2, Yield::Destroy)
    );
    assert!(
        public
            .events
            .iter()
            .any(|e| e.kind == "rival_strike_launched" && e.body == Some(2))
    );
    assert!(public.bodies[0].arsenal.is_none());
    assert!(public.bodies[1].interception.is_none());
    assert_eq!(public.bodies[1].intel, before.bodies[1].intel);
}

#[test]
fn both_penetrating_yields_cancel_the_active_sequence_on_impact() {
    for y in [Yield::Destroy, Yield::Cripple] {
        let mut snap = armed().snapshot();
        snap.state.locations[1]
            .infrastructure
            .push(installation(K::AscensionComplex, 1));
        snap.state.players[1].training = Some(starforge_core::TrainingRunState {
            exposure_used: false,
            target_tier: 5,
            progress_ticks: 1,
            required_ticks: 1000,
            required_training_throughput: 1,
            ascension_site_location_id: Some(2),
            stalled: false,
        });
        let mut game = GameSession::from_snapshot(snap);
        let c = shoot(2, y);
        let eta = game.preview(PLAYER, c.clone()).unwrap().ticks.unwrap();
        order(&mut game, PLAYER, c);
        game.advance_ticks(eta - 1);
        assert!(f(&game, RIVAL).training.is_some());
        game.advance_tick();
        assert!(f(&game, RIVAL).training.is_none());
        assert!(
            f(&game, RIVAL)
                .events
                .iter()
                .any(|e| e.kind == "ascension_interrupted" && e.body == Some(2))
        );
    }
}

#[test]
fn deferred_repairs_and_recent_damage_open_faults_while_healthy_worlds_have_zero_risk() {
    for (damaged, expected) in [(false, "deferred"), (true, "fighting")] {
        let mut snap = scene().snapshot();
        snap.config.balance.wear.light_rate = 0;
        snap.config.balance.wear.industrial_rate = 0;
        snap.config.balance.wear.datacenter_rate = 0;
        snap.config.balance.wear.hazard_extra = 0;
        snap.config.balance.wear.relay_rate = Some(0);
        let mut healthy = GameSession::from_snapshot(snap.clone());
        healthy.advance_ticks(640);
        assert!(
            f(&healthy, PLAYER)
                .events
                .iter()
                .all(|e| e.kind != "incident_opened")
        );
        if damaged {
            snap.state.locations[0].friction.damaged_until = 2000;
        } else {
            for i in &mut snap.state.locations[0].infrastructure {
                i.wear = snap.config.balance.wear.degraded;
                i.condition = Condition::Degraded;
            }
        }
        let mut game = GameSession::from_snapshot(snap);
        while f(&game, PLAYER).incidents.is_empty() && game.current_tick().0 < 1600 {
            game.advance_tick();
        }
        assert!(f(&game, PLAYER).incidents[0].text.contains(expected));
    }
}

#[test]
fn a_stockpiled_standard_or_aggressor_uses_the_right_yield_against_a_fortified_target() {
    use starforge_core::config::Personality;
    for (persona, y) in [
        (Personality::Standard, Yield::Cripple),
        (Personality::Aggressor, Yield::Destroy),
    ] {
        let mut snap = armed().snapshot();
        let bots = snap.config.balance.skirmish.as_mut().unwrap();
        bots.personalities.insert(PLAYER, persona);
        let policy = bots.tuning(PLAYER);
        snap.state.locations[1]
            .infrastructure
            .push(installation(K::DefenseLattice, 2));
        if y == Yield::Cripple {
            snap.state.locations[1]
                .infrastructure
                .push(installation(K::AscensionComplex, 1));
            snap.state.players[1].training = Some(starforge_core::TrainingRunState {
                exposure_used: false,
                target_tier: 5,
                progress_ticks: 0,
                required_ticks: 600,
                required_training_throughput: 1,
                ascension_site_location_id: Some(2),
                stalled: false,
            });
        }
        let mut game = GameSession::from_snapshot(snap);
        let command = starforge_core::bot::decide_with(&f(&game, PLAYER), policy).unwrap();
        assert_eq!(command, shoot(8, y));
        let eta = game
            .preview(PLAYER, command.clone())
            .unwrap()
            .ticks
            .unwrap();
        order(&mut game, PLAYER, command);
        game.advance_ticks(eta);
        assert!(
            f(&game, PLAYER)
                .events
                .iter()
                .any(|e| e.kind == "strike_landed")
        );
        assert_eq!(f(&game, PLAYER).bodies[1].destroyed, y == Yield::Destroy);
        assert!(f(&game, RIVAL).training.is_none());
    }
}
