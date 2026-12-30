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
        .set_level(ResearchBranch::Technology(Track::Military), 4);
    s.state.locations[0]
        .infrastructure
        .push(installation(K::StrategicArsenal, 3));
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
            "known_rival_arsenal",
        ] {
            assert!(b.get(k).is_some(), "{mode} {k}")
        }
        assert_eq!(fr["frame"]["incidents"], json!([]));
        assert_eq!(b["destroyed"], false);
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
fn each_installation_starts_at_its_age_and_advances_once_per_age() {
    let base = scene().snapshot();
    for kind in starforge_core::infrastructure_family_kinds() {
        let first = match kind {
            K::ShipyardRing | K::DefenseLattice | K::SolarArray | K::ComputePlatform => 2,
            K::StrategicArsenal => 3,
            K::AscensionComplex => 4,
            K::MilitaryWorks | K::Datacenter | K::MiningSite | K::EnergyProducer => 1,
        };
        let mut snap = base.clone();
        snap.state.locations[0]
            .infrastructure
            .retain(|i| i.kind != *kind);
        let action = Command::Upgrade {
            body: 1,
            infra: kind.clone(),
        };
        for target in first..=4 {
            if target > 1 {
                snap.state.players[0].model_tier = target - 1;
                let mut locked = GameSession::from_snapshot(snap.clone());
                let frame = f(&locked, PLAYER);
                let row = infrastructure(&frame, 1, kind.clone());
                assert_eq!((row.min_level, row.max_level), (first, 4));
                let quote = row.upgrade.as_ref().unwrap();
                assert!(!quote.enabled, "{kind:?} at level {target}");
                let err = locked
                    .issue_frame_command(PLAYER, action.clone())
                    .unwrap_err();
                assert_eq!(err.code, "tier_required");
                assert_eq!(quote.reason.as_ref(), Some(&err.message));
            }
            snap.state.players[0].model_tier = target;
            if target == 3 {
                snap.state.players[0]
                    .research
                    .levels
                    .insert(Track::Military, 3);
            }
            let mut game = GameSession::from_snapshot(snap);
            let frame = f(&game, PLAYER);
            let quote = infrastructure(&frame, 1, kind.clone())
                .upgrade
                .as_ref()
                .unwrap();
            assert!(
                quote.enabled,
                "{kind:?} at level {target}: {:?}",
                quote.reason
            );
            order(&mut game, PLAYER, action.clone());
            game.advance_ticks(quote.ticks);
            assert_eq!(
                infrastructure(&f(&game, PLAYER), 1, kind.clone()).level,
                target,
                "{kind:?}"
            );
            snap = game.snapshot();
        }
        let mut capped = GameSession::from_snapshot(snap);
        assert!(
            infrastructure(&f(&capped, PLAYER), 1, kind.clone())
                .upgrade
                .is_none()
        );
        assert_eq!(
            capped.issue_frame_command(PLAYER, action).unwrap_err().code,
            "max_infrastructure_level"
        );
    }
}

#[test]
fn late_installations_require_a_working_local_datacenter() {
    for kind in [K::StrategicArsenal, K::AscensionComplex] {
        for outage in [false, true] {
            let mut snap = scene().snapshot();
            snap.state.players[0]
                .research
                .levels
                .insert(Track::Military, 3);
            let home = &mut snap.state.locations[0];
            if outage {
                home.friction.outage = Some((K::Datacenter, 15));
            } else {
                let dc = home
                    .infrastructure
                    .iter_mut()
                    .find(|i| i.kind == K::Datacenter)
                    .unwrap();
                dc.wear = snap.config.balance.wear.offline;
                dc.condition = Condition::Offline;
            }
            let mut game = GameSession::from_snapshot(snap);
            let frame = f(&game, PLAYER);
            let quote = infrastructure(&frame, 1, kind.clone())
                .upgrade
                .as_ref()
                .unwrap();
            assert!(!quote.enabled);
            let err = game
                .issue_frame_command(
                    PLAYER,
                    Command::Upgrade {
                        body: 1,
                        infra: kind.clone(),
                    },
                )
                .unwrap_err();
            assert_eq!(quote.reason.as_ref(), Some(&err.message));
        }
    }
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
    snap.state.players[0]
        .research
        .levels
        .insert(Track::Military, 2);
    s = GameSession::from_snapshot(snap);
    let research = Command::StartResearch {
        track: Track::Military,
        technology: None,
    };
    assert!(!s.preview(PLAYER, research.clone()).unwrap().enabled);
    let mut g = scene();
    for ticks in [50, 90] {
        order(&mut g, PLAYER, research.clone());
        g.advance_ticks(ticks);
    }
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
    for n in 1..=12 {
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
    assert!(
        !g.preview(PLAYER, shoot(13, Yield::Cripple))
            .unwrap()
            .enabled
    );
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
    assert_eq!(f(&g, RIVAL).bodies[1].interception, Some(4));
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
fn homeworld_destruction_ends_the_siege_and_eliminates_the_owner() {
    for (n, y, destroyed) in [
        (3, Yield::Cripple, false),
        (3, Yield::Destroy, false),
        (4, Yield::Destroy, true),
    ] {
        let mut s = armed().snapshot();
        s.state.locations[4].controller = None;
        s.state.locations[4].territory = TerritoryState::Neutral;
        let l = &mut s.state.locations[1];
        l.infrastructure.push(installation(K::MilitaryWorks, 1));
        l.military.forces = Forces {
            ships: 2,
            troops: 4,
        };
        l.military.siege = Some(Siege {
            landing_deferred: false,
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
            assert!(fr.bodies[1].destroyed && fr.players[1].defeated);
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
            for seat in [PLAYER, RIVAL] {
                let e = f(&g, seat)
                    .events
                    .into_iter()
                    .find(|e| e.kind == "player_defeated")
                    .unwrap();
                assert_eq!((e.actor_id, e.target_id), (Some(RIVAL), None));
            }
            assert!(g.state().locations[1].stockpiles.is_zero());
        } else {
            assert!(
                l.infrastructure
                    .iter()
                    .all(|i| i.condition == Condition::Offline)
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
        landing_deferred: false,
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
fn every_fault_has_a_costed_response_and_a_bounded_default_and_obeys_agent_scope() {
    use super::tests::keys;
    for (index, k) in [K::EnergyProducer, K::Datacenter, K::MiningSite]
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
            ["reactor_fault", "cooling_failure", "mine_cave_in",][index]
        );
        assert!(f(&g, RIVAL).incidents.is_empty());
        let mut failover = g.snapshot();
        let research = &mut failover.state.players[0].research;
        research.levels.insert(Track::Defense, 3);
        research
            .alternatives
            .entry(Track::Defense)
            .or_default()
            .insert(3);
        let mut failover = GameSession::from_snapshot(failover);
        assert_eq!(
            f(&failover, PLAYER).incidents[0].responses[1].outage_ticks,
            8
        );
        order(
            &mut failover,
            PLAYER,
            Command::RespondIncident {
                incident: 1,
                response: "continue".into(),
            },
        );
        assert_eq!(
            failover.state().locations[0].friction.outage,
            Some((k.clone(), 8))
        );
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
            .push(installation(K::AscensionComplex, 4));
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
        if y == Yield::Destroy {
            assert_eq!(game.victory_path(), Some("conquest"));
            assert!(f(&game, RIVAL).players[1].defeated);
            continue;
        }
        assert!(game.victory_path().is_none());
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
                .push(installation(K::AscensionComplex, 4));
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
            assert_eq!(
                b.defence.as_ref().unwrap().observed_tick,
                before.bodies[1].intel_tick
            );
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
    b.infrastructure
        .retain(|i| matches!(i.kind, K::EnergyProducer | K::MiningSite | K::Datacenter));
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
        b.military.siege = Some(Siege {
            landing_deferred: false,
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
        .push(installation(K::MilitaryWorks, 1));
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

fn infrastructure(fr: &Frame, body: u32, kind: K) -> &starforge_core::frame::Infra {
    fr.bodies
        .iter()
        .find(|b| b.id == body)
        .unwrap()
        .infrastructure
        .as_ref()
        .unwrap()
        .iter()
        .find(|i| i.kind == <&str>::from(&kind))
        .unwrap()
}

#[test]
fn recycling_prices_completed_levels_and_releases_the_berth_at_completion() {
    let mut g = scene();
    let body = 1;
    let infra = K::ComputePlatform;
    let mut spent = Stock::default();
    for level in 1..=2 {
        let mut snap = g.snapshot();
        snap.state.players[0].research.industry_level = level;
        g = GameSession::from_snapshot(snap);
        let build = Command::Upgrade {
            body,
            infra: infra.clone(),
        };
        let quote = g.preview(PLAYER, build.clone()).unwrap();
        spent.add_assign(&Stock {
            common_materials: quote.cost.common,
            volatiles: quote.cost.volatiles,
            rare_materials: quote.cost.rare,
        });
        order(&mut g, PLAYER, build);
        g.advance_ticks(quote.ticks.unwrap());
    }
    let before = f(&g, PLAYER);
    let option = infrastructure(&before, body, infra.clone())
        .recycle
        .as_ref()
        .unwrap();
    let refund = &option.refund;
    assert_eq!(
        (refund.common, refund.volatiles, refund.rare),
        (
            spent.common_materials / 2,
            spent.volatiles / 2,
            spent.rare_materials / 2
        )
    );
    assert!(option.enabled);
    let teardown = Command::Recycle {
        body,
        infra: infra.clone(),
    };
    assert_eq!(g.preview(PLAYER, teardown.clone()).unwrap().ticks, Some(5));
    order(&mut g, PLAYER, teardown);
    let pending = f(&g, PLAYER);
    assert_eq!(pending.stockpiles, before.stockpiles);
    assert_eq!(
        infrastructure(&pending, body, infra.clone())
            .project
            .as_ref()
            .unwrap()
            .kind,
        "recycle"
    );
    same(&g, 5);
    g.advance_ticks(4);
    let last = f(&g, PLAYER);
    assert_eq!(last.bodies[0].orbital_slots, before.bodies[0].orbital_slots);
    assert_eq!(
        infrastructure(&last, body, infra.clone()).level,
        infra.min_level() + 1
    );
    g.advance_tick();
    let done = f(&g, PLAYER);
    assert_eq!(
        done.stockpiles.common,
        last.stockpiles.common + done.income.common + refund.common
    );
    assert_eq!(
        done.stockpiles.rare,
        last.stockpiles.rare + done.income.rare + refund.rare
    );
    assert_eq!(
        done.stockpiles.volatiles,
        last.stockpiles.volatiles + done.income.volatiles + refund.volatiles
    );
    let slots = |f: &Frame| f.bodies[0].orbital_slots.as_ref().unwrap().used;
    assert_eq!(slots(&done) + 1, slots(&before));
    let row = infrastructure(&done, body, infra);
    assert_eq!(row.level, 0);
    assert!(row.recycle.is_none() && row.upgrade.as_ref().unwrap().enabled);
    let event = done
        .events
        .iter()
        .find(|e| e.kind == "infra_recycled")
        .unwrap();
    assert_eq!(
        serde_json::to_value(event).unwrap()["data"]["refund"],
        json!(refund)
    );
    assert!(
        !f(&g, RIVAL)
            .events
            .iter()
            .any(|e| e.kind == "infra_recycled")
    );
}

#[test]
fn mining_quotes_match_production_and_probe_quotes_match_flights_in_every_mode() {
    use starforge_core::session::exchange::Material::{Common, Rare, Volatiles};
    for mode in [MatchMode::Opening, MatchMode::Skirmish, MatchMode::Full] {
        let mut g = new_game(42, mode).unwrap();
        let start = f(&g, PLAYER);
        assert!(
            start.bodies[0]
                .mining
                .as_ref()
                .unwrap()
                .iter()
                .filter(|o| o.active)
                .count()
                == 1
        );
        for b in &start.bodies[1..] {
            assert!(b.mining.is_none());
        }
        let destination = &start.bodies[3];
        let survey = destination.survey.as_ref().unwrap();
        let mut surveyed = g.snapshot();
        surveyed.state.players[0]
            .visibility
            .mark_surveyed(destination.id);
        let convoy = f(&GameSession::from_snapshot(surveyed), PLAYER).bodies[3]
            .claim
            .as_ref()
            .unwrap()
            .ticks;
        assert_eq!(survey.ticks, convoy.div_ceil(4).max(3));
        order(
            &mut g,
            PLAYER,
            Command::Survey {
                target: destination.id,
            },
        );
        assert_eq!(
            f(&g, PLAYER).transits[0].arrive_tick,
            u64::from(survey.ticks)
        );
        for material in [Volatiles, Rare, Common] {
            let before = f(&g, PLAYER);
            let options = before.bodies[0].mining.as_ref().unwrap();
            assert_eq!(
                options.iter().map(|o| o.material).collect::<Vec<_>>(),
                [Common, Volatiles, Rare]
            );
            let quote = options.iter().find(|o| o.material == material).unwrap();
            assert!(quote.enabled && quote.reason.is_none());
            order(&mut g, PLAYER, Command::SetMining { body: 1, material });
            let after = f(&g, PLAYER);
            assert_eq!(after.stockpiles, before.stockpiles);
            assert_eq!(after.tick, before.tick);
            assert_eq!(quote.retool_ticks, 10);
            assert_eq!(after.bodies[0].retooling_ticks, Some(10));
            assert_eq!(
                (
                    after.income.common,
                    after.income.volatiles,
                    after.income.rare
                ),
                (0, 0, 0)
            );
            assert!(
                after.bodies[0]
                    .mining
                    .as_ref()
                    .unwrap()
                    .iter()
                    .any(|o| o.active && o.material == material)
            );
            assert_eq!(
                serde_json::to_value(after.events.last().unwrap()).unwrap()["data"]["material"],
                json!(material)
            );
            g.advance_ticks(4);
            assert_eq!(f(&g, PLAYER).bodies[0].retooling_ticks, Some(6));
            if material == Common {
                g.advance_ticks(6);
                let ready = f(&g, PLAYER);
                assert_eq!(ready.bodies[0].retooling_ticks, None);
                assert_eq!(ready.income, quote.income);
                assert_eq!(ready.stockpiles, after.stockpiles);
                g.advance_tick();
                assert_eq!(
                    f(&g, PLAYER).stockpiles.common,
                    ready.stockpiles.common + quote.income.common
                );
            }
        }
        let mut snap = g.snapshot();
        for world in &mut snap.state.locations {
            if world.territory == TerritoryState::Destroyed {
                continue;
            }
            world.territory = TerritoryState::Owned;
            world.controller = Some(PLAYER);
            world.infrastructure = vec![installation(K::MiningSite, 1)];
        }
        for b in f(&GameSession::from_snapshot(snap), PLAYER).bodies {
            assert!(
                b.mining
                    .as_ref()
                    .unwrap()
                    .iter()
                    .all(|o| o.material.units(&o.income) > 0)
            );
            let t = b.traits.unwrap();
            assert_eq!(
                t.richness,
                <&str>::from(t.yields.common.max(t.yields.volatiles).max(t.yields.rare))
            );
        }
    }
}

#[test]
fn recycle_refuses_protected_sites_sieges_and_unfinished_work() {
    let original = armed().snapshot();
    for case in [
        "unbuilt",
        "foreign",
        "contested",
        "siege",
        "ascension",
        "upgrade",
        "units",
        "warhead",
    ] {
        let mut snap = original.clone();
        let l = &mut snap.state.locations[0];
        let (body, infra) = match case {
            "unbuilt" => (1, K::ComputePlatform),
            "foreign" => (2, K::MiningSite),
            "contested" => {
                l.territory = TerritoryState::Contested;
                (1, K::MiningSite)
            }
            "siege" => {
                l.military.siege = Some(Siege {
                    landing_deferred: false,
                    attacker: RIVAL,
                    forces: Forces {
                        ships: 1,
                        troops: 0,
                    },
                    hold_ticks: None,
                    capture_at: None,
                });
                (1, K::MiningSite)
            }
            "ascension" => {
                l.infrastructure.push(installation(K::AscensionComplex, 4));
                snap.state.players[0].training = Some(starforge_core::TrainingRunState {
                    target_tier: 5,
                    ascension_site_location_id: Some(1),
                    exposure_used: false,
                    stalled: false,
                    progress_ticks: 1,
                    required_ticks: 240,
                    required_training_throughput: 120,
                });
                (1, K::AscensionComplex)
            }
            "units" => {
                l.infrastructure.push(installation(K::ShipyardRing, 2));
                l.military.queue.push(UnitKind::Warship);
                (1, K::ShipyardRing)
            }
            "warhead" => {
                l.friction.warhead_work = Some(5);
                (1, K::StrategicArsenal)
            }
            _ => (1, K::MiningSite),
        };
        let mut g = GameSession::from_snapshot(snap);
        if case == "upgrade" {
            order(
                &mut g,
                PLAYER,
                Command::Upgrade {
                    body,
                    infra: infra.clone(),
                },
            );
        }
        let cmd = Command::Recycle {
            body,
            infra: infra.clone(),
        };
        let preview = g.preview(PLAYER, cmd.clone()).unwrap();
        assert!(!preview.enabled, "{case}");
        assert_eq!(
            g.issue_frame_command(PLAYER, cmd).unwrap_err().message,
            preview.reason.unwrap()
        );
        if !matches!(case, "foreign" | "contested") {
            let fr = f(&g, PLAYER);
            let opt = &infrastructure(&fr, body, infra).recycle;
            if matches!(case, "unbuilt") {
                assert!(opt.is_none());
            } else {
                assert!(!opt.as_ref().unwrap().enabled && opt.as_ref().unwrap().reason.is_some());
            }
        }
    }
}

#[test]
fn recycling_changes_income_compute_training_and_relay_accounting_on_completion() {
    for infra in [K::EnergyProducer, K::Datacenter, K::MiningSite] {
        let mut g = new_game(42, MatchMode::Opening).unwrap();
        let mut snap = g.snapshot();
        snap.state.locations[2].controller = Some(PLAYER);
        snap.state.locations[2].territory = TerritoryState::Owned;
        snap.state.locations[2].relay_status = RelayStatus::Connected;
        snap.state.locations[2].infrastructure = vec![];
        for i in &mut snap.state.locations[0].infrastructure {
            if matches!(i.kind, K::EnergyProducer | K::Datacenter) {
                i.tier = 3;
            }
        }
        let l = &mut snap.state.locations[0];
        l.stockpiles = Stock {
            common_materials: 5000,
            volatiles: 5000,
            rare_materials: 5000,
        };
        g = GameSession::from_snapshot(snap);
        order(&mut g, PLAYER, Command::StartTraining);
        order(
            &mut g,
            PLAYER,
            Command::Recycle {
                body: 1,
                infra: infra.clone(),
            },
        );
        g.advance_ticks(4);
        assert!(!f(&g, PLAYER).training.unwrap().stalled);
        g.advance_tick();
        let after = f(&g, PLAYER);
        assert_eq!(infrastructure(&after, 1, infra.clone()).level, 0);
        if infra == K::MiningSite {
            assert_eq!(
                after.income.common + after.income.rare + after.income.volatiles,
                0
            );
            assert!(after.bodies[0].mining.is_none());
        } else {
            assert_eq!(after.compute.throughput, 0);
            assert!(after.training.unwrap().stalled);
        }
    }
}

#[test]
fn older_saves_and_removed_orders_are_refused_at_the_abi() {
    let mut sim = Simulator::default();
    request(&mut sim, json!({"op":"new_game","mode":"full","seed":42}));
    for version in 1..4 {
        let old = request(
            &mut sim,
            json!({"op":"load","snapshot":json!({"version":version}).to_string()}),
        );
        assert_eq!(old["code"], "invalid_snapshot");
        assert_eq!(
            old["message"],
            "This save is from an earlier version of the game."
        );
    }
    for removed in [
        json!({"type":"relocate_capital","body":1}),
        json!({"type":"upgrade","body":1,"infra":"command_nexus"}),
        json!({"type":"upgrade","body":1,"infra":"relay_uplink"}),
    ] {
        assert_eq!(
            request(&mut sim, json!({"op":"command","command":removed}))["code"],
            "invalid_request"
        );
    }
    let legacy = "overdrive";
    let rejected = request(
        &mut sim,
        json!({"op":"command","command":{"type":format!("set_{legacy}"),"body":1,"on":true}}),
    );
    assert_eq!(rejected["code"], "invalid_request");
    assert!(
        !request(&mut sim, json!({"op":"frame","events_from":0}))
            .to_string()
            .contains(legacy)
    );
}

#[test]
fn a_siege_suspends_pending_teardown_and_protects_the_installation() {
    let mut game = scene();
    order(
        &mut game,
        PLAYER,
        Command::Recycle {
            body: 1,
            infra: K::Datacenter,
        },
    );
    game.advance_ticks(4);
    let mut snap = game.snapshot();
    snap.state.locations[0].military.siege = Some(Siege {
        landing_deferred: false,
        hold_ticks: None,
        attacker: RIVAL,
        forces: Forces {
            ships: 1,
            troops: 0,
        },
        capture_at: None,
    });
    let mut game = GameSession::from_snapshot(snap);
    game.advance_ticks(6);
    let held = f(&game, PLAYER);
    let row = infrastructure(&held, 1, K::Datacenter);
    assert_eq!(row.level, 4);
    assert_eq!(row.project.as_ref().unwrap().remaining_ticks, 1);
    assert!(!held.events.iter().any(|e| e.kind == "infra_recycled"));
    let mut snap = game.snapshot();
    snap.state.locations[0].military.siege = None;
    let mut game = GameSession::from_snapshot(snap);
    game.advance_tick();
    assert_eq!(infrastructure(&f(&game, PLAYER), 1, K::Datacenter).level, 0);
}

#[test]
fn penetrating_salvo_hits_both_sides_present_during_a_round_interval() {
    let mut s = armed().snapshot();
    s.state.locations[0].military.forces = Forces {
        ships: 6,
        troops: 4,
    };
    s.state.locations[1].military.forces = Forces {
        ships: 6,
        troops: 2,
    };
    let mut g = GameSession::from_snapshot(s);
    order(&mut g, PLAYER, shoot(5, Yield::Cripple));
    order(
        &mut g,
        PLAYER,
        Command::SendFleet {
            origin: 1,
            target: 2,
            ships: 6,
            troops: 4,
        },
    );
    let mut s = g.snapshot();
    for t in &mut s.state.transits {
        t.depart_tick = TickId(0);
        t.eta_tick = TickId(if t.salvo.is_some() { 2 } else { 1 });
    }
    let mut g = GameSession::from_snapshot(s);
    g.advance_ticks(2);
    let l = &g.state().locations[1];
    assert_eq!(
        l.military.forces,
        Forces {
            ships: 3,
            troops: 1
        }
    );
    let battle = l.military.battle.as_ref().unwrap();
    assert_eq!(
        battle.fleet,
        Forces {
            ships: 3,
            troops: 2
        }
    );
    assert_eq!(battle.rounds, 0);
    same(&g, 30);
}

#[test]
fn v5_loads_and_a_rebuilt_mine_starts_immediately_on_its_best_material() {
    let mut old = serde_json::to_value(scene().snapshot()).unwrap();
    old["version"] = 5.into();
    old["config"]["balance"]
        .as_object_mut()
        .unwrap()
        .remove("retool_ticks");
    old["config"]["balance"]["skirmish"]["war"]
        .as_object_mut()
        .unwrap()
        .remove("round_ticks");
    for l in old["state"]["locations"].as_array_mut().unwrap() {
        l.as_object_mut().unwrap().remove("retooling_ticks");
    }
    let mut g = GameSession::from_snapshot_json(&old.to_string()).unwrap();
    assert_eq!(g.config().balance.retool_ticks, 10);
    assert_eq!(g.config().balance.war().unwrap().round_ticks, 5);
    order(
        &mut g,
        PLAYER,
        Command::SetMining {
            body: 1,
            material: starforge_core::session::exchange::Material::Rare,
        },
    );
    order(
        &mut g,
        PLAYER,
        Command::Recycle {
            body: 1,
            infra: K::MiningSite,
        },
    );
    g.advance_ticks(5);
    let b = &f(&g, PLAYER).bodies[0];
    assert!(b.mining.is_none() && b.retooling_ticks.is_none());
    let build = Command::Upgrade {
        body: 1,
        infra: K::MiningSite,
    };
    let ticks = g.preview(PLAYER, build.clone()).unwrap().ticks.unwrap();
    order(&mut g, PLAYER, build);
    g.advance_ticks(ticks);
    let b = &f(&g, PLAYER).bodies[0];
    let active = b
        .mining
        .as_ref()
        .unwrap()
        .iter()
        .find(|o| o.active)
        .unwrap();
    assert_eq!(
        active.material,
        starforge_core::session::exchange::Material::Common
    );
    assert_eq!(active.retool_ticks, 0);
    assert!(b.retooling_ticks.is_none());
    assert_eq!(b.output.as_ref().unwrap().income, active.income);
}

#[test]
fn standalone_strike_matches_live_impact_and_bill() {
    for (ships, lattice, ground, blockaded, n, y) in [
        (0, 0, 0, false, 1, Yield::Cripple),
        (2, 2, 3, false, 4, Yield::Destroy),
        (3, 2, 2, true, 3, Yield::Destroy),
        (4, 2, 4, true, 8, Yield::Destroy),
        (1, 0, 0, false, 1, Yield::Destroy),
        (3, 2, 1, false, 8, Yield::Cripple),
    ] {
        let mut s = armed().snapshot();
        let l = &mut s.state.locations[1];
        l.military.forces.ships = ships;
        for (k, level) in [(K::DefenseLattice, lattice), (K::MilitaryWorks, ground)] {
            if level > 0 {
                l.infrastructure.push(installation(k, level));
            }
        }
        if blockaded {
            l.military.siege = Some(Siege {
                attacker: PLAYER,
                forces: Forces {
                    ships: 1,
                    troops: 0,
                },
                capture_at: None,
                hold_ticks: None,
                landing_deferred: false,
            });
        }
        let mut game = GameSession::from_snapshot(s);
        let forecast = request(
            &mut Simulator::default(),
            json!({"op":"forecast_strike","mode":"full","warheads":n,"yield":y,
            "world":{"lattice":lattice,"ground_site":ground,"ships":ships,"blockaded":blockaded}}),
        );
        assert_eq!(forecast["ok"], true, "{forecast}");
        let forecast = &forecast["forecast"];
        let defense = f(&game, RIVAL).bodies[1].interception.unwrap();
        assert_eq!(forecast["needed_to_cripple"], defense + 1);
        assert_eq!(forecast["needed_to_destroy"], defense + 2);
        let r = game
            .config()
            .balance
            .friction
            .as_ref()
            .unwrap()
            .ordnance
            .as_ref()
            .unwrap();
        assert_eq!(forecast["build"]["ticks"], r.build_ticks.get() * n);
        assert_eq!(
            forecast["build"]["cost"],
            json!(starforge_core::frame::Resources::from(
                &starforge_core::war::batch_cost(&r.cost, n)
            ))
        );
        assert_eq!(
            forecast["build"]["arsenal_levels"],
            n.div_ceil(r.capacity_per_level).max(3)
        );
        let launch = shoot(n, y);
        let eta = game.preview(PLAYER, launch.clone()).unwrap().ticks.unwrap();
        order(&mut game, PLAYER, launch);
        game.advance_ticks(eta);
        let impact = game.state().locations[1].last_impact.unwrap().salvo;
        assert_eq!(forecast["intercepted"], impact.intercepted);
        assert_eq!(forecast["landed"], impact.landed);
        assert_eq!(forecast["result"], json!(impact.result));
    }
}

#[test]
fn standalone_battle_matches_live_stages_strengths_casualties_and_hold() {
    use starforge_core::war::Stance::{Press, Steady};
    let mut outcomes = std::collections::BTreeSet::new();
    // The sixth case begins its first defended engagement on the surface.
    for (a, d, lattice, site, cut, tech, coordinators, stances) in [
        (
            (6, 3),
            (6, 2),
            0,
            0,
            false,
            0,
            [None, None],
            [Steady, Steady],
        ),
        (
            (7, 5),
            (5, 4),
            2,
            1,
            false,
            0,
            [None, None],
            [Press, Steady],
        ),
        (
            (14, 0),
            (3, 6),
            2,
            1,
            false,
            2,
            [Some(3), Some(2)],
            [Steady, Press],
        ),
        (
            (6, 5),
            (2, 4),
            2,
            1,
            true,
            2,
            [Some(4), Some(2)],
            [Steady, Steady],
        ),
        (
            (14, 2),
            (3, 4),
            2,
            2,
            false,
            2,
            [Some(3), Some(4)],
            [Press, Press],
        ),
        ((1, 5), (0, 4), 0, 1, true, 0, [None, None], [Press, Steady]),
        ((1, 1), (0, 0), 0, 0, false, 0, [None, None], [Press, Press]),
        (
            (6, 4),
            (0, 0),
            2,
            2,
            false,
            2,
            [None, Some(3)],
            [Steady, Press],
        ),
    ] {
        let mut s = scene().snapshot();
        let fleet = Forces {
            ships: a.0,
            troops: a.1,
        };
        s.state.locations[0].military.forces = fleet;
        let garrison = Forces {
            ships: d.0,
            troops: d.1,
        };
        let l = &mut s.state.locations[1];
        l.military.forces = garrison;
        if lattice > 0 {
            l.infrastructure
                .push(installation(K::DefenseLattice, lattice));
        }
        if site > 0 {
            l.infrastructure.push(installation(K::MilitaryWorks, site));
        }
        if cut {
            l.relay_status = RelayStatus::Disconnected;
            l.relay_restore_at = Some(TickId(2000));
        }
        // Another working colony keeps the defender's agent allocated even when this relay falls.
        for (p, tier) in s.state.players.iter_mut().zip(coordinators) {
            p.model_tier = tier.unwrap_or(4);
            p.research
                .set_level(ResearchBranch::Technology(Track::Military), tech);
        }
        let mut game = GameSession::from_snapshot(s);
        game.advance_tick();
        for (p, tier) in [PLAYER, RIVAL].into_iter().zip(coordinators) {
            if tier.is_some() {
                order(
                    &mut game,
                    p,
                    Command::DeployAgent {
                        agent: AgentKind::BattleCoordinator,
                    },
                );
            }
        }
        let attacker = json!({"ships":a.0,"troops":a.1,"military":tech,"coordinator_tier":coordinators[0],"stance":stances[0]});
        let world = json!({"ships":d.0,"troops":d.1,"military":tech,"coordinator_tier":coordinators[1],"stance":stances[1],"lattice":lattice,"ground_site":site,"cut_off":cut});
        let quote = request(
            &mut Simulator::default(),
            json!({"op":"forecast_battle","mode":"full","attacker":attacker,"world":world}),
        );
        assert_eq!(quote["ok"], true, "{quote}");
        let forecast = &quote["forecast"];
        let w = game.config().balance.war().unwrap();
        assert_eq!(
            forecast["build"]["ticks"],
            w.warship.ticks * a.0 + w.ground_force.ticks * a.1
        );
        let mut cost = starforge_core::war::batch_cost(&w.warship.cost, a.0);
        cost.add_assign(&starforge_core::war::batch_cost(&w.ground_force.cost, a.1));
        assert_eq!(
            forecast["build"]["cost"],
            json!(starforge_core::frame::Resources::from(&cost))
        );
        assert_eq!(
            forecast["build"]["shipyard_levels"],
            a.0.div_ceil(w.warship.support).max(2)
        );
        assert_eq!(
            forecast["build"]["works_levels"],
            a.1.div_ceil(w.ground_force.support)
        );
        let send = Command::SendFleet {
            origin: 1,
            target: 2,
            ships: a.0,
            troops: a.1,
        };
        let eta = game.preview(PLAYER, send.clone()).unwrap().ticks.unwrap();
        order(&mut game, PLAYER, send);
        game.advance_ticks(eta);
        if game.state().locations[1].military.battle.is_some() {
            for (id, stance) in [PLAYER, RIVAL].into_iter().zip(stances) {
                if stance != Steady {
                    order(&mut game, id, Command::SetStance { body: 2, stance });
                }
            }
        }
        let mut previous_a = fleet;
        let mut previous_d = garrison;
        let mut stages = 0;
        while let Some(engagement) = f(&game, PLAYER).bodies[1]
            .contest
            .as_ref()
            .and_then(|c| c.engagement.clone())
        {
            let stage = &forecast["stages"][stages];
            assert_eq!(stage["stage"], json!(engagement.stage));
            assert_eq!(stage["attacker"]["strength"], engagement.attacker.strength);
            assert_eq!(stage["defender"]["strength"], engagement.defender.strength);
            assert_eq!(stage["defender"]["fixed"], engagement.defender.fixed);
            let mut rounds = 0;
            let start = game.current_tick().0;
            while game.state().locations[1]
                .military
                .battle
                .as_ref()
                .is_some_and(|b| b.stage == engagement.stage)
            {
                game.advance_ticks(engagement.round_ticks);
                rounds += 1;
            }
            let military = &game.state().locations[1].military;
            let left = military
                .siege
                .as_ref()
                .map_or(Forces::default(), |s| s.forces);
            let win = match engagement.stage {
                starforge_core::war::Stage::Orbit => left.ships > 0,
                starforge_core::war::Stage::Surface => {
                    military.siege.as_ref().unwrap().capture_at.is_some()
                }
            };
            assert_eq!(stage["winner"], if win { "attacker" } else { "defender" });
            assert_eq!(stage["rounds"], rounds);
            assert_eq!(stage["ticks"], game.current_tick().0 - start);
            assert_eq!(stage["attacker"]["losses"], json!(previous_a.minus(left)));
            assert_eq!(
                stage["defender"]["losses"],
                json!(previous_d.minus(military.forces))
            );
            previous_a = left;
            previous_d = military.forces;
            stages += 1;
        }
        assert_eq!(forecast["stages"].as_array().unwrap().len(), stages);
        let l = &game.state().locations[1];
        let siege = l.military.siege.as_ref();
        let (result, hold) = match siege {
            None => ("repelled_in_orbit", None),
            Some(s) if s.capture_at.is_some() => (
                "occupation",
                s.capture_at.map(|t| t.0 - game.current_tick().0),
            ),
            Some(s) if s.landing_deferred => ("landing_repelled", None),
            _ => ("blockade", None),
        };
        assert_eq!(forecast["result"], result);
        assert_eq!(forecast["hold_ticks"], json!(hold));
        assert_eq!(
            forecast["attacker_left"],
            json!(siege.map_or(Forces::default(), |s| s.forces))
        );
        assert_eq!(forecast["defender_left"], json!(l.military.forces));
        outcomes.insert(result);
    }
    assert_eq!(
        outcomes,
        [
            "repelled_in_orbit",
            "landing_repelled",
            "occupation",
            "blockade"
        ]
        .into()
    );
}

#[test]
fn flexible_economy_changes_quotes_orders_and_the_next_income_tick() {
    use starforge_core::session::exchange::Material::{Common, Rare};
    let mut s = scene().snapshot();
    let research = &mut s.state.players[0].research;
    research.levels.insert(Track::Economy, 4);
    research
        .alternatives
        .insert(Track::Economy, [2, 3, 4].into());
    s.state.locations[0].installed_cost.insert(
        K::MiningSite,
        Stock {
            common_materials: 100,
            volatiles: 10,
            rare_materials: 20,
        },
    );
    let mut g = GameSession::from_snapshot(s);
    let before = f(&g, PLAYER);
    assert!(
        before
            .exchange
            .as_ref()
            .unwrap()
            .iter()
            .all(|o| o.rate == 3)
    );
    assert!(f(&g, RIVAL).exchange.unwrap().iter().all(|o| o.rate == 5));
    let trade = Command::Exchange {
        give: Common,
        get: Rare,
        amount: 7,
    };
    assert_eq!(g.preview(PLAYER, trade.clone()).unwrap().cost.common, 21);
    order(&mut g, PLAYER, trade);
    let traded = f(&g, PLAYER);
    assert_eq!(traded.stockpiles.common, before.stockpiles.common - 21);
    assert_eq!(traded.stockpiles.rare, before.stockpiles.rare + 7);
    let option = traded.bodies[0]
        .mining
        .as_ref()
        .unwrap()
        .iter()
        .find(|o| !o.active && o.enabled)
        .unwrap();
    assert_eq!(option.retool_ticks, 0);
    let switch = Command::SetMining {
        body: 1,
        material: option.material,
    };
    assert_eq!(g.preview(PLAYER, switch.clone()).unwrap().ticks, Some(0));
    order(&mut g, PLAYER, switch);
    let switched = f(&g, PLAYER);
    assert_eq!(switched.bodies[0].retooling_ticks, None);
    assert_eq!(
        switched.bodies[0].output.as_ref().unwrap().income,
        option.income
    );
    g.advance_tick();
    let extracted = f(&g, PLAYER);
    assert_eq!(
        extracted.stockpiles.common,
        switched.stockpiles.common + switched.income.common
    );
    assert_eq!(
        extracted.stockpiles.rare,
        switched.stockpiles.rare + switched.income.rare
    );
    let recycle = infrastructure(&extracted, 1, K::MiningSite)
        .recycle
        .as_ref()
        .unwrap();
    assert_eq!(recycle.ticks, 1);
    assert_eq!(
        (
            recycle.refund.common,
            recycle.refund.volatiles,
            recycle.refund.rare
        ),
        (90, 9, 18)
    );
    let teardown = Command::Recycle {
        body: 1,
        infra: K::MiningSite,
    };
    assert_eq!(g.preview(PLAYER, teardown.clone()).unwrap().ticks, Some(1));
    order(&mut g, PLAYER, teardown);
    g.advance_tick();
    let after = f(&g, PLAYER);
    assert_eq!(infrastructure(&after, 1, K::MiningSite).level, 0);
    assert_eq!(
        after.stockpiles.common,
        extracted.stockpiles.common + after.income.common + 90
    );
    assert_eq!(
        after.stockpiles.rare,
        extracted.stockpiles.rare + after.income.rare + 18
    );
}

#[test]
fn reserve_factories_and_faster_assembly_match_the_mixed_queue_and_bill() {
    use UnitKind::{GroundForce, Warship};
    let mut s = scene().snapshot();
    let research = &mut s.state.players[0].research;
    research.levels.insert(Track::Military, 3);
    research.alternatives.insert(Track::Military, [2, 3].into());
    s.state.locations[0].infrastructure.extend([
        installation(K::ShipyardRing, 2),
        installation(K::MilitaryWorks, 1),
    ]);
    let mut g = GameSession::from_snapshot(s);
    let fr = f(&g, PLAYER);
    let units = fr.bodies[0].units.as_ref().unwrap();
    let ship = units.iter().find(|u| u.unit == Warship).unwrap();
    let troop = units.iter().find(|u| u.unit == GroundForce).unwrap();
    assert_eq!((ship.ticks, ship.supported.total), (22, 12));
    assert_eq!((troop.ticks, troop.supported.total), (13, 10));
    let build = |unit, count| Command::BuildUnit {
        body: 1,
        unit,
        count,
    };
    assert!(!g.preview(PLAYER, build(Warship, 13)).unwrap().enabled);
    assert!(g.preview(PLAYER, build(Warship, 12)).unwrap().enabled);
    order(&mut g, PLAYER, build(Warship, 1));
    g.advance_ticks(5);
    assert_eq!(
        g.preview(PLAYER, build(GroundForce, 2)).unwrap().ticks,
        Some(17 + 26)
    );
    order(&mut g, PLAYER, build(GroundForce, 2));
    assert_eq!(
        g.preview(PLAYER, build(Warship, 1)).unwrap().ticks,
        Some(17 + 26 + 22)
    );
    g.advance_ticks(42);
    assert_eq!(
        g.state().locations[0].military.forces,
        Forces {
            ships: 1,
            troops: 1
        }
    );
    g.advance_tick();
    assert_eq!(
        g.state().locations[0].military.forces,
        Forces {
            ships: 1,
            troops: 2
        }
    );
    let result = request(
        &mut Simulator::default(),
        json!({
            "op":"forecast_battle","mode":"full",
            "attacker":{"ships":12,"troops":10,"military":3,"military_alternatives":[2,3],"stance":"steady"},
            "world":{"ships":1,"troops":1,"stance":"steady","lattice":0,"ground_site":0,"cut_off":false}
        }),
    );
    assert_eq!(result["ok"], true, "{result}");
    let bill = &result["forecast"]["build"];
    assert_eq!(bill["shipyard_levels"], 2);
    assert_eq!(bill["works_levels"], 1);
    assert_eq!(bill["ticks"], 12 * 22 + 10 * 13);
}

#[test]
fn payload_fabrication_extends_each_arsenal_and_preserves_destructive_salvos() {
    let mut s = armed().snapshot();
    s.state.players[0]
        .research
        .alternatives
        .insert(Track::Military, [3, 4].into());
    s.state.locations[0].friction.warheads = 15;
    let mut g = GameSession::from_snapshot(s);
    let build = Command::BuildWarhead { body: 1 };
    let arsenal = f(&g, PLAYER).bodies[0].arsenal.clone().unwrap();
    assert_eq!((arsenal.capacity, arsenal.build.ticks), (16, 60));
    assert_eq!(g.preview(PLAYER, build.clone()).unwrap().ticks, Some(60));
    order(&mut g, PLAYER, build.clone());
    g.advance_ticks(59);
    assert_eq!(g.state().locations[0].friction.warheads, 15);
    g.advance_tick();
    assert_eq!(g.state().locations[0].friction.warheads, 16);
    assert!(!g.preview(PLAYER, build).unwrap().enabled);
    assert!(
        g.preview(PLAYER, shoot(16, Yield::Destroy))
            .unwrap()
            .enabled
    );
    let mut sim = Simulator::default();
    for (n, level) in [(16, 3), (20, 4), (21, 0)] {
        let result = request(
            &mut sim,
            json!({
                "op":"forecast_strike","mode":"full","payload_fabrication":true,
                "warheads":n,"yield":"destroy","world":{"ships":0,"lattice":0,"ground_site":0,"blockaded":false}
            }),
        );
        assert_eq!(result["ok"], level > 0, "{result}");
        if level > 0 {
            let bill = &result["forecast"]["build"];
            assert_eq!(bill["arsenal_levels"], level);
            assert_eq!(bill["ticks"], n * 60);
        }
    }
}

fn with_projects(g: &GameSession, track: Track, projects: &[&str]) -> GameSession {
    let mut snap = g.snapshot();
    let rules = snap.config.balance.mind.as_ref().unwrap();
    let ids: Vec<_> = projects.iter().map(|id| (*id).to_owned()).collect();
    assert!(
        snap.state.players[0]
            .research
            .set_completed(rules, track, &ids)
    );
    GameSession::from_snapshot(snap)
}

#[test]
fn crewed_flights_share_drive_upgrades_while_probes_raids_and_strikes_are_separate() {
    let mut s = armed().snapshot();
    s.config.balance.travel.min = 60;
    s.config.balance.travel.max = 60;
    s.state.locations[0].military.forces.ships = 1;
    s.state.locations[3].hostile_remnant = None;
    s.state.players[0].visibility.mark_surveyed(4);
    let start = GameSession::from_snapshot(s);
    let survey = Command::Survey { target: 6 };
    let claim = Command::Claim { target: 4 };
    let raid = Command::Raid { target: 2 };
    let fleet = Command::SendFleet {
        origin: 1,
        target: 3,
        ships: 1,
        troops: 0,
    };
    let strike = shoot(3, Yield::Destroy);
    let flight = |game: &GameSession, command: &Command| {
        let mut g = game.clone();
        let quote = g.preview(PLAYER, command.clone()).unwrap();
        assert!(quote.enabled, "{command:?}: {:?}", quote.reason);
        let ticks = quote.ticks.unwrap();
        order(&mut g, PLAYER, command.clone());
        let transit = &g.state().transits[0];
        assert_eq!(transit.depart_tick, game.current_tick());
        assert_eq!(transit.eta_tick.0, game.current_tick().0 + u64::from(ticks));
        ticks
    };
    let survey_base = flight(&start, &survey);
    let claim_base = flight(&start, &claim);
    let fleet_base = flight(&start, &fleet);
    let civil = with_projects(
        &start,
        Track::Economy,
        &["economy_1", "common_sorting", "fast_claims"],
    );
    assert_eq!(flight(&civil, &survey), survey_base);
    assert!(flight(&civil, &claim) < claim_base);
    assert!(flight(&civil, &fleet) < fleet_base);
    let scouting = with_projects(&start, Track::Economy, &["economy_1", "fast_surveys"]);
    assert!(flight(&scouting, &survey) < survey_base);
    assert_eq!(flight(&scouting, &claim), claim_base);
    assert_eq!(flight(&scouting, &fleet), fleet_base);
    let logistics = with_projects(
        &start,
        Track::Economy,
        &["economy_1", "economy_2", "fast_claims"],
    );
    assert!(flight(&logistics, &claim) < flight(&civil, &claim));
    let escort = with_projects(&start, Track::Military, &["escort_drives"]);
    assert_eq!(flight(&escort, &fleet), flight(&civil, &fleet));
    assert_eq!(flight(&escort, &claim), flight(&civil, &claim));
    assert_eq!(flight(&escort, &raid), 60);
    assert_eq!(flight(&escort, &survey), survey_base);
    let both = with_projects(&civil, Track::Military, &["escort_drives"]);
    assert!(flight(&both, &claim) < flight(&civil, &claim));
    assert!(flight(&both, &fleet) < flight(&civil, &fleet));
    let military = with_projects(
        &start,
        Track::Military,
        &["troop_drills", "raid_drives", "siege_drives"],
    );
    assert_eq!(flight(&military, &fleet), fleet_base);
    assert_eq!(flight(&military, &raid), 48);
    assert_eq!(flight(&military, &strike), 48 + 2 * 51);
    let strategic = with_projects(
        &start,
        Track::Military,
        &[
            "escort_drives",
            "military_3",
            "raid_drives",
            "ship_assembly",
        ],
    );
    assert!(!strategic.preview(PLAYER, strike).unwrap().enabled);
    assert_eq!(flight(&strategic, &shoot(2, Yield::Cripple)), 48 + 2 * 60);
}

#[test]
fn sorting_adds_one_unit_only_to_the_focused_material_of_online_mines() {
    use starforge_core::session::exchange::Material::{Common, Rare, Volatiles};
    let mut s = scene().snapshot();
    s.state.locations[2]
        .infrastructure
        .iter_mut()
        .find(|i| i.kind == K::MiningSite)
        .unwrap()
        .wear = s.config.balance.wear.offline;
    let base = with_projects(
        &GameSession::from_snapshot(s),
        Track::Economy,
        &["economy_1", "economy_2_alt"],
    );
    let mut sorted = with_projects(
        &base,
        Track::Economy,
        &[
            "economy_1",
            "economy_2_alt",
            "common_sorting",
            "volatile_sorting",
            "rare_sorting",
        ],
    );
    let before = f(&base, PLAYER);
    for q in before.bodies[0].mining.as_ref().unwrap() {
        let mut expected = q.income.clone();
        match q.material {
            Common => expected.common += 1,
            Volatiles => expected.volatiles += 1,
            Rare => expected.rare += 1,
        }
        let fr = f(&sorted, PLAYER);
        let quote = fr.bodies[0]
            .mining
            .as_ref()
            .unwrap()
            .iter()
            .find(|o| o.material == q.material)
            .unwrap();
        assert_eq!(quote.income, expected);
        if !quote.active {
            order(
                &mut sorted,
                PLAYER,
                Command::SetMining {
                    body: 1,
                    material: q.material,
                },
            );
        }
        let live = f(&sorted, PLAYER);
        assert_eq!(live.bodies[0].output.as_ref().unwrap().income, expected);
        assert_eq!(live.income, expected);
    }
}

#[test]
fn repair_drones_reduce_repair_ticks_even_with_free_repairs() {
    let mut s = scene().snapshot();
    let home = &mut s.state.locations[0];
    home.infrastructure
        .iter_mut()
        .find(|i| i.kind == K::Datacenter)
        .unwrap()
        .wear = s.config.balance.wear.offline;
    home.build_capacity = starforge_core::BuildCapacity::Standard;
    home.has_environmental_hazard = false;
    let free = with_projects(
        &GameSession::from_snapshot(s),
        Track::Defense,
        &["defense_2_alt"],
    );
    let cmd = Command::Repair {
        body: 1,
        infra: K::Datacenter,
    };
    assert_eq!(free.preview(PLAYER, cmd.clone()).unwrap().ticks, Some(5));
    let mut repaired = with_projects(
        &free,
        Track::Economy,
        &[
            "economy_1",
            "common_sorting",
            "volatile_sorting",
            "salvage_crews",
        ],
    );
    let preview = repaired.preview(PLAYER, cmd.clone()).unwrap();
    assert_eq!(preview.ticks, Some(4));
    assert_eq!(preview.cost, (&Stock::default()).into());
    order(&mut repaired, PLAYER, cmd);
    repaired.advance_ticks(3);
    assert_eq!(
        infrastructure(&f(&repaired, PLAYER), 1, K::Datacenter)
            .project
            .as_ref()
            .unwrap()
            .remaining_ticks,
        1
    );
    repaired.advance_tick();
    assert_eq!(
        repaired.state().locations[0]
            .infrastructure
            .iter()
            .find(|i| i.kind == K::Datacenter)
            .unwrap()
            .condition,
        Condition::Operational
    );
}

#[test]
fn independent_military_projects_stack_and_match_the_forecast_bill() {
    use UnitKind::{GroundForce, Warship};
    let mut s = scene().snapshot();
    s.state.locations[0].infrastructure.extend([
        installation(K::ShipyardRing, 2),
        installation(K::MilitaryWorks, 1),
    ]);
    let base = GameSession::from_snapshot(s);
    let projects = [
        "military_2_alt",
        "troop_drills",
        "military_3_alt",
        "ship_assembly",
        "forward_bases",
    ];
    let mut game = with_projects(&base, Track::Military, &projects);
    let quote = |game: &GameSession, unit| {
        let frame = f(game, PLAYER);
        let q = frame.bodies[0]
            .units
            .as_ref()
            .unwrap()
            .iter()
            .find(|q| q.unit == unit)
            .unwrap();
        (q.ticks, q.supported.total)
    };
    let trained = with_projects(&base, Track::Military, &["troop_drills"]);
    assert_eq!(quote(&trained, GroundForce), (15, 6));
    assert_eq!(quote(&trained, Warship), (28, 8));
    assert_eq!(quote(&game, GroundForce), (9, 12));
    assert_eq!(quote(&game, Warship), (18, 12));
    for unit in [Warship, GroundForce] {
        let cmd = Command::BuildUnit {
            body: 1,
            unit,
            count: 1,
        };
        let ticks = if unit == Warship { 18 } else { 27 };
        assert_eq!(
            game.preview(PLAYER, cmd.clone()).unwrap().ticks,
            Some(ticks)
        );
        order(&mut game, PLAYER, cmd);
    }
    game.advance_ticks(27);
    assert_eq!(
        game.state().locations[0].military.forces,
        Forces {
            ships: 1,
            troops: 1
        }
    );

    let forecast = |ids: &[&str]| {
        request(
            &mut Simulator::default(),
            json!({
                "op":"forecast_battle","mode":"full",
                "attacker":{"ships":12,"troops":12,"military":0,"military_projects":ids,"stance":"steady"},
                "world":{"ships":1,"troops":1,"stance":"steady","lattice":0,"ground_site":0,"cut_off":false}
            }),
        )
    };
    let result = forecast(&projects);
    assert_eq!(result["ok"], true, "{result}");
    let bill = &result["forecast"]["build"];
    assert_eq!(bill["shipyard_levels"], 2);
    assert_eq!(bill["works_levels"], 1);
    assert_eq!(bill["ticks"], 12 * (18 + 9));
    assert_eq!(forecast(&["troop_drills", "troop_drills"])["ok"], false);
    assert_eq!(forecast(&["troop_drills", "forward_bases"])["ok"], false);
    assert_eq!(forecast(&["fast_surveys"])["ok"], false);
}
