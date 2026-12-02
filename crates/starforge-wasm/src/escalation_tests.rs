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
            keys(
                &b["overdrive"],
                "on enabled reason effect delta would_unstall",
            )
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
            let mut lost = g.clone();
            lost.advance_ticks(fr.collapse.unwrap().remaining_ticks as u32);
            for seat in [PLAYER, RIVAL] {
                let e = f(&lost, seat)
                    .events
                    .into_iter()
                    .find(|e| e.kind == "player_defeated")
                    .unwrap();
                assert_eq!((e.actor_id, e.target_id), (Some(RIVAL), None));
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

#[test]
fn stopped_salvo_updates_interception_for_all_seats_without_revealing_other_defences() {
    let observer = PlayerId(3);
    let mut snap = armed().snapshot();
    snap.state
        .players
        .push(starforge_core::PlayerState::new(observer));
    snap.config.balance.skirmish.as_mut().unwrap().sensor_radius = 1;
    let mut game = GameSession::from_snapshot(snap);
    let before = f(&game, PLAYER);
    assert!(!before.bodies[1].in_sensor_range);
    assert_eq!(
        before.bodies[1]
            .strike
            .as_ref()
            .unwrap()
            .destroy
            .warheads_needed,
        2
    );

    order(&mut game, PLAYER, shoot(4, Yield::Destroy));
    let eta = f(&game, PLAYER).transits[0].arrive_tick;
    let mut snap = game.snapshot();
    snap.state.locations[1].military.forces.ships = 12;
    let mut game = GameSession::from_snapshot(snap);
    for viewer in [PLAYER, RIVAL, observer] {
        let frame = f(&game, viewer);
        assert!(frame.bodies[1].last_salvo.is_none());
        let launch = frame
            .events
            .iter()
            .find(|e| e.kind.ends_with("strike_launched"))
            .unwrap();
        assert_eq!(launch.transit, Some(frame.transits[0].id));
        assert_eq!(
            serde_json::to_value(launch.strike).unwrap(),
            json!({
                "yield":"destroy","launched":4,"intercepted":null,"landed":null
            })
        );
    }
    game.advance_ticks(eta as u32);
    for viewer in [PLAYER, RIVAL, observer] {
        let frame = f(&game, viewer);
        let b = &frame.bodies[1];
        assert_eq!(b.interception, Some(6));
        assert_eq!(b.intel_tick, Some(eta));
        assert_eq!(
            serde_json::to_value(b.last_salvo).unwrap(),
            json!({
                "tick":eta, "by_id":1, "yield":"destroy", "launched":4, "intercepted":4, "landed":0, "result":"stopped"
            })
        );
        let launch = frame
            .events
            .iter()
            .find(|e| e.kind.ends_with("strike_launched"))
            .unwrap();
        let outcome = frame
            .events
            .iter()
            .find(|e| e.kind == "strike_intercepted")
            .unwrap();
        assert_eq!(launch.transit, outcome.transit);
        assert_eq!(
            serde_json::to_value(outcome.strike).unwrap(),
            json!({
                "yield":"destroy","launched":4,"intercepted":4,"landed":0
            })
        );
        if viewer == PLAYER {
            assert_eq!(b.forces, before.bodies[1].forces);
            let options = b.strike.as_ref().unwrap();
            assert_eq!(
                (
                    options.cripple.warheads_needed,
                    options.destroy.warheads_needed
                ),
                (7, 8)
            );
            assert!(!options.cripple.stale && !options.cripple.enabled);
        } else if viewer == observer {
            assert!(b.forces.is_none() && b.defence.is_none() && b.infrastructure.is_none());
        }
    }
    let forecast =
        serde_json::to_value(game.preview(PLAYER, shoot(1, Yield::Cripple)).unwrap()).unwrap();
    assert_eq!(
        forecast["forecast"]["effect"],
        "All warheads will be intercepted."
    );
    assert_eq!(forecast["forecast"]["stale"], false);
    game.advance_tick();
    assert!(
        f(&game, PLAYER).bodies[1]
            .strike
            .as_ref()
            .unwrap()
            .cripple
            .stale
    );
    assert_eq!(f(&game, observer).bodies[1].intel_tick, Some(eta));
    same(&game, 1);
}

#[test]
fn cripple_damage_persists_until_the_last_affected_family_is_repaired() {
    let mut snap = armed().snapshot();
    let offline = snap.config.balance.wear.offline;
    let b = &mut snap.state.locations[1];
    b.infrastructure.retain(|i| {
        matches!(
            i.kind,
            K::EnergyProducer | K::MiningSite | K::RelayUplink | K::Datacenter
        )
    });
    let mine = b
        .infrastructure
        .iter_mut()
        .find(|i| i.kind == K::MiningSite)
        .unwrap();
    mine.wear = offline;
    mine.condition = Condition::Offline;
    let mut game = GameSession::from_snapshot(snap);
    let eta = game
        .preview(PLAYER, shoot(2, Yield::Cripple))
        .unwrap()
        .ticks
        .unwrap();
    order(&mut game, PLAYER, shoot(2, Yield::Cripple));
    game.advance_ticks(eta);
    let fr = f(&game, RIVAL);
    assert!(fr.bodies[1].crippled);
    let contact = fr
        .events
        .iter()
        .find(|e| e.kind == "rival_strike_launched")
        .unwrap()
        .transit
        .unwrap();
    for event in ["strike_landed", "world_crippled"] {
        let e = fr.events.iter().find(|e| e.kind == event).unwrap();
        assert_eq!(e.transit, Some(contact));
        assert_eq!(e.strike.unwrap().landed, Some(2));
    }
    // Remove sensor coverage after the attacker sees the impact.
    let mut snap = game.snapshot();
    snap.config.balance.skirmish.as_mut().unwrap().sensor_radius = 1;
    let mut game = GameSession::from_snapshot(snap);
    for (infra, still_crippled) in [(K::Datacenter, true), (K::EnergyProducer, false)] {
        let repair = Command::Repair { body: 2, infra };
        let ticks = game.preview(RIVAL, repair.clone()).unwrap().ticks.unwrap();
        order(&mut game, RIVAL, repair);
        assert!(f(&game, RIVAL).bodies[1].crippled);
        game.advance_ticks(ticks);
        assert_eq!(f(&game, RIVAL).bodies[1].crippled, still_crippled);
    }
    assert!(f(&game, PLAYER).bodies[1].crippled);
    assert_eq!(game.state().locations[1].working_level(K::MiningSite), 0);
    assert_eq!(
        f(&game, RIVAL).bodies[1].last_salvo,
        fr.bodies[1].last_salvo
    );
}

#[test]
fn a_disarmed_salvo_has_no_hits_or_interceptions() {
    let mut game = armed();
    order(&mut game, PLAYER, shoot(3, Yield::Cripple));
    let mut snap = game.snapshot();
    snap.state.locations[1].controller = Some(PLAYER);
    snap.state.transits[0].eta_tick = TickId(1);
    let mut game = GameSession::from_snapshot(snap);
    game.advance_tick();
    for viewer in [PLAYER, RIVAL] {
        let fr = f(&game, viewer);
        let b = &fr.bodies[1];
        assert!(!b.crippled);
        let salvo = b.last_salvo.unwrap();
        assert_eq!((salvo.launched, salvo.intercepted, salvo.landed), (3, 0, 0));
        assert_eq!(
            salvo.result,
            starforge_core::escalation::SalvoOutcome::Disarmed
        );
        let event = fr
            .events
            .iter()
            .find(|e| e.kind == "strike_disarmed")
            .unwrap();
        assert!(event.transit.is_some());
        assert_eq!(event.strike.unwrap().intercepted, Some(0));
        assert_eq!(event.strike.unwrap().landed, Some(0));
    }
}

#[test]
fn overdrive_delta_matches_the_compute_gauges_in_both_directions() {
    for connected in [true, false] {
        let mut snap = scene().snapshot();
        if !connected {
            snap.state.locations[0].relay_status = RelayStatus::Disconnected;
        }
        let mut game = GameSession::from_snapshot(snap);
        for on in [true, false] {
            let before = f(&game, PLAYER);
            let offer = before.bodies[0].overdrive.as_ref().unwrap();
            let delta = offer.delta.as_ref().unwrap();
            assert!(!offer.would_unstall);
            order(&mut game, PLAYER, Command::SetOverdrive { body: 1, on });
            let after = f(&game, PLAYER).compute;
            for (quoted, old, new) in [
                (delta.energy, before.compute.energy, after.energy),
                (delta.capacity, before.compute.capacity, after.capacity),
                (
                    delta.throughput,
                    before.compute.throughput,
                    after.throughput,
                ),
            ] {
                assert_eq!(quoted, i64::from(new) - i64::from(old));
                if !connected {
                    assert_eq!(quoted, 0);
                }
            }
        }
    }
    let mut snap = scene().snapshot();
    snap.state.locations[0]
        .infrastructure
        .retain(|i| !matches!(i.kind, K::Datacenter | K::EnergyProducer));
    let offer = f(&GameSession::from_snapshot(snap), PLAYER).bodies[0]
        .overdrive
        .clone()
        .unwrap();
    assert!(!offer.enabled && !offer.would_unstall && offer.delta.is_none());
}

#[test]
fn overdrive_predicts_when_training_ascension_and_research_resume() {
    use starforge_core::{AgentAssignment, ResearchProjectState, TrainingRunState};
    let mut snap = scene().snapshot();
    let third = &mut snap.state.locations[3];
    third.territory = TerritoryState::Owned;
    third.controller = Some(PLAYER);
    third.relay_status = RelayStatus::Connected;
    third.infrastructure = vec![installation(K::RelayUplink, 1)];
    let baseline = GameSession::from_snapshot(snap);
    let normal = f(&baseline, PLAYER).compute;
    let mut boosted = baseline.clone();
    order(
        &mut boosted,
        PLAYER,
        Command::SetOverdrive { body: 1, on: true },
    );
    let boosted = f(&boosted, PLAYER).compute;
    assert!(boosted.free > normal.free);
    for kind in ["training", "ascension", "research"] {
        for enough in [true, false] {
            let mut snap = baseline.snapshot();
            let p = &mut snap.state.players[0];
            let required = boosted.free + u32::from(!enough);
            if kind == "research" {
                p.agents.push(AgentAssignment {
                    role: "maintenance_overseer".into(),
                    scope: "empire".into(),
                    reserved_throughput: 8,
                    suspended: false,
                });
                p.research.active_project = Some(ResearchProjectState {
                    branch: ResearchBranch::Technology(Track::DatacenterSystems),
                    target_level: 1,
                    progress_ticks: 0,
                    required_ticks: 200,
                    required_research_throughput: required - 8,
                    paused: false,
                });
            } else {
                if kind == "ascension" {
                    snap.state.locations[0]
                        .infrastructure
                        .push(installation(K::AscensionComplex, 1));
                }
                p.training = Some(TrainingRunState {
                    exposure_used: false,
                    target_tier: if kind == "ascension" { 5 } else { 2 },
                    ascension_site_location_id: (kind == "ascension").then_some(1),
                    progress_ticks: 0,
                    required_ticks: 200,
                    required_training_throughput: required,
                    stalled: false,
                });
            }
            let mut g = GameSession::from_snapshot(snap);
            let stalled = |g: &GameSession| {
                let p = &g.state().players[0];
                p.training.as_ref().is_some_and(|r| r.stalled)
                    || p.research.active_project.as_ref().is_some_and(|r| r.paused)
            };
            assert!(stalled(&g));
            let before = f(&g, PLAYER);
            assert_eq!(
                before.bodies[0].overdrive.as_ref().unwrap().would_unstall,
                enough,
                "{kind}"
            );
            order(&mut g, PLAYER, Command::SetOverdrive { body: 1, on: true });
            assert_eq!(stalled(&g), !enough, "{kind}");
            assert!(
                !f(&g, PLAYER).bodies[0]
                    .overdrive
                    .as_ref()
                    .unwrap()
                    .would_unstall
            );
        }
    }

    let mut snap = baseline.snapshot();
    snap.state.locations[2].relay_status = RelayStatus::Disconnected;
    snap.state.locations[2]
        .infrastructure
        .push(installation(K::AscensionComplex, 1));
    snap.state.players[0].training = Some(TrainingRunState {
        exposure_used: false,
        target_tier: 5,
        ascension_site_location_id: Some(3),
        progress_ticks: 0,
        required_ticks: 200,
        required_training_throughput: 1,
        stalled: false,
    });
    let mut g = GameSession::from_snapshot(snap);
    assert!(
        !f(&g, PLAYER).bodies[0]
            .overdrive
            .as_ref()
            .unwrap()
            .would_unstall
    );
    order(&mut g, PLAYER, Command::SetOverdrive { body: 1, on: true });
    assert!(f(&g, PLAYER).training.unwrap().stalled);
}

#[test]
fn blockade_defaults_an_open_incident_on_arrival_without_payment_or_cascade() {
    let mut snap = scene().snapshot();
    snap.state.locations[1].military.forces.ships = 20;
    let mut g = GameSession::from_snapshot(snap);
    let fleet = Command::SendFleet {
        origin: 2,
        target: 1,
        ships: 20,
        troops: 0,
    };
    order(&mut g, RIVAL, fleet);
    let mut snap = g.snapshot();
    snap.state.transits[0].eta_tick = TickId(1);
    snap.state.locations[0].friction.incident = Some(IncidentState {
        id: 1,
        family: K::Datacenter,
        cause: "Recent fighting damaged the installation.".into(),
        opened: 0,
        deadline: 24,
        cascade: true,
    });
    snap.state.last_incident = 1;
    let mut control = snap.clone();
    control.state.locations[0].friction.incident = None;
    let mut control = GameSession::from_snapshot(control);
    let mut g = GameSession::from_snapshot(snap);
    assert_eq!(f(&g, PLAYER).incidents.len(), 1);
    g.advance_tick();
    control.advance_tick();
    let fr = f(&g, PLAYER);
    assert!(fr.incidents.is_empty());
    assert!(fr.bodies[0].contest.is_some() && fr.bodies[0].disconnected);
    assert!(g.state().locations[0].friction.outage.is_none());
    assert_eq!(g.state().rng_state, control.state().rng_state);
    assert_eq!(
        g.state().players[0].treasury,
        control.state().players[0].treasury
    );
    assert_eq!(
        fr.bodies[0].local_stock,
        f(&control, PLAYER).bodies[0].local_stock
    );
    let event = fr
        .events
        .iter()
        .find(|e| e.kind == "incident_defaulted")
        .unwrap();
    assert_eq!(event.tick, 1);
    assert!(
        event
            .text
            .contains("continue operation. No cascade occurred.")
    );
}

#[test]
fn incidents_cannot_open_under_blockade_or_occupation_without_ships() {
    for ships in [0, 1] {
        let mut snap = scene().snapshot();
        let b = &mut snap.state.locations[0];
        b.friction.damaged_until = 5000;
        b.friction.overdrive = true;
        b.military.siege = Some(Siege {
            hold_ticks: None,
            attacker: RIVAL,
            forces: Forces { ships, troops: 1 },
            capture_at: (ships == 0).then_some(TickId(5000)),
        });
        let mut g = GameSession::from_snapshot(snap);
        g.advance_ticks(1200);
        assert!(g.state().locations[0].military.siege.is_some());
        assert!(
            f(&g, PLAYER)
                .events
                .iter()
                .all(|e| e.kind != "incident_opened" || e.body != Some(1))
        );
    }
}

#[test]
fn simultaneous_salvos_keep_distinct_contacts_and_the_latest_public_result() {
    let mut snap = armed().snapshot();
    snap.state.locations[4]
        .infrastructure
        .push(installation(K::DefenseLattice, 1));
    let mut g = GameSession::from_snapshot(snap);
    for n in [1, 3] {
        order(
            &mut g,
            PLAYER,
            Command::LaunchStrike {
                origin: 1,
                target: 5,
                warheads: n,
                r#yield: Yield::Destroy,
            },
        );
    }
    let flights = f(&g, RIVAL).transits;
    assert_eq!(flights[0].arrive_tick, flights[1].arrive_tick);
    assert_ne!(flights[0].id, flights[1].id);
    g.advance_ticks(flights[0].arrive_tick as u32);
    let fr = f(&g, RIVAL);
    let events: Vec<_> = fr.events.iter().filter(|e| e.strike.is_some()).collect();
    assert_eq!(events.len(), 5);
    for (event, flight, kind, intercepted, landed) in [
        (&events[0], &flights[0], "rival_strike_launched", None, None),
        (&events[1], &flights[1], "rival_strike_launched", None, None),
        (
            &events[2],
            &flights[0],
            "strike_intercepted",
            Some(1),
            Some(0),
        ),
        (&events[3], &flights[1], "strike_landed", Some(1), Some(2)),
        (&events[4], &flights[1], "world_destroyed", Some(1), Some(2)),
    ] {
        assert_eq!(event.kind, kind);
        assert_eq!(event.transit, Some(flight.id));
        let data = event.strike.unwrap();
        assert_eq!(data.r#yield, Yield::Destroy);
        assert_eq!(data.launched, flight.strike.unwrap().warheads);
        assert_eq!((data.intercepted, data.landed), (intercepted, landed));
    }
    assert_eq!(events[2].text, "Ember. Defences stopped the warhead.");
    assert_eq!(
        events[4].text,
        "Ember. The world and all forces there were destroyed."
    );
    assert!(fr.collapse.is_none());
    assert!(!fr.bodies[4].crippled);
    assert_eq!(
        serde_json::to_value(fr.bodies[4].last_salvo).unwrap(),
        json!({
            "tick": fr.tick, "by_id":1, "yield":"destroy", "launched":3, "intercepted":1, "landed":2, "result":"destroyed"
        })
    );
}

#[test]
fn aggressor_stops_ordering_a_salvo_its_public_result_shows_cannot_penetrate() {
    use starforge_core::config::Personality;
    let mut snap = armed().snapshot();
    let bots = snap.config.balance.skirmish.as_mut().unwrap();
    bots.personalities.insert(PLAYER, Personality::Aggressor);
    let policy = bots.tuning(PLAYER);
    snap.state.locations[1]
        .infrastructure
        .push(installation(K::DefenseLattice, 2));
    let mut snap = GameSession::from_snapshot(snap).snapshot();
    snap.config.balance.skirmish.as_mut().unwrap().sensor_radius = 1;
    snap.state.locations[1].military.forces.ships = 20;
    let mut g = GameSession::from_snapshot(snap);
    assert_eq!(
        starforge_core::bot::decide_with(&f(&g, PLAYER), policy),
        Some(shoot(8, Yield::Destroy))
    );
    order(&mut g, PLAYER, shoot(1, Yield::Cripple));
    let mut snap = g.snapshot();
    snap.state.transits[0].eta_tick = TickId(1);
    let mut g = GameSession::from_snapshot(snap);
    g.advance_tick();
    let frame = f(&g, PLAYER);
    let target = &frame.bodies[1];
    assert!(!target.in_sensor_range);
    assert_eq!(target.interception, Some(12));
    assert!(!target.strike.as_ref().unwrap().cripple.enabled);
    assert!(!matches!(
        starforge_core::bot::decide_with(&frame, policy),
        Some(Command::LaunchStrike { target: 2, .. })
    ));
}
