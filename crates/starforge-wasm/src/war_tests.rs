//! Deterministic engagements from both seats through the same commands as the browser.
use super::*;
use starforge_core::{
    InfrastructureCondition as Condition, InfrastructureKind as Kind,
    InfrastructureState as Building, RelayStatus, ResourceStockpiles, TerritoryState,
    frame::Owner,
    war::{Forces, ResultStage, UnitKind::*},
};
const ENEMY: PlayerId = PlayerId(2);
fn facility(k: Kind, level: u8) -> Building {
    Building {
        kind: k,
        tier: level,
        condition: Condition::Operational,
        wear: 0,
    }
}
fn forces(ships: u32, troops: u32) -> Forces {
    Forces { ships, troops }
}
fn game() -> GameSession {
    let mut s = new_game(42, MatchMode::Skirmish).unwrap().snapshot();
    s.config
        .balance
        .skirmish
        .as_mut()
        .unwrap()
        .bot_players
        .clear();
    s.config.balance.skirmish.as_mut().unwrap().sensor_radius = 4000;
    for p in &mut s.state.players {
        p.model_tier = 2;
    }
    for (i, owner) in [(0, PLAYER), (1, ENEMY), (2, PLAYER), (4, ENEMY)] {
        let l = &mut s.state.locations[i];
        l.controller = Some(owner);
        l.territory = TerritoryState::Owned;
        l.relay_status = RelayStatus::Connected;
        l.infrastructure = vec![
            facility(Kind::CommandNexus, 1),
            facility(Kind::RelayUplink, 1),
            facility(Kind::MiningSite, 1),
            facility(Kind::Datacenter, 3),
            facility(Kind::EnergyProducer, 3),
        ];
        l.stockpiles = ResourceStockpiles {
            common_materials: 9000,
            volatiles: 9000,
            rare_materials: 9000,
        };
    }
    for i in [0, 1] {
        s.state.locations[i].infrastructure.extend([
            facility(Kind::MilitaryWorks, 2),
            facility(Kind::ShipyardRing, 2),
        ]);
    }
    for p in &mut s.state.players {
        for id in [1, 2, 3, 5] {
            p.visibility.mark_surveyed(id);
        }
    }
    GameSession::from_snapshot(s)
}
fn issue(g: &mut GameSession, p: PlayerId, c: Command) {
    g.issue_frame_command(p, c).unwrap();
}
fn fleet(origin: u32, target: u32, ships: u32, troops: u32) -> Command {
    Command::SendFleet {
        origin,
        target,
        ships,
        troops,
    }
}
fn arrival(g: &mut GameSession, p: PlayerId, c: Command) {
    let eta = g.preview(p, c.clone()).unwrap().ticks.unwrap();
    issue(g, p, c);
    g.advance_ticks(eta);
}
fn roundtrip(g: &GameSession, ticks: u32) {
    let mut original = g.clone();
    let mut loaded = GameSession::from_snapshot_json(&g.snapshot_json().unwrap()).unwrap();
    for t in [0, 1, ticks] {
        original.advance_ticks(t);
        loaded.advance_ticks(t);
        assert_eq!(original.state(), loaded.state());
        for p in [PLAYER, ENEMY] {
            assert_eq!(original.frame(p, 0).unwrap(), loaded.frame(p, 0).unwrap());
        }
    }
}
#[test]
fn orbital_slots_reserve_queued_families_and_the_model_unlocks_both_factories() {
    let mut s = game().snapshot();
    s.state.locations[0].orbital_slots = 3;
    s.state.players[0].model_tier = 1;
    let mut g = GameSession::from_snapshot(s);
    let upgrade = |k| Command::Upgrade { body: 1, infra: k };
    for k in [Kind::MilitaryWorks, Kind::ShipyardRing] {
        assert!(!g.preview(PLAYER, upgrade(k)).unwrap().enabled);
    }
    issue(&mut g, PLAYER, upgrade(Kind::DefenseLattice));
    assert_eq!(
        g.frame(PLAYER, 0).unwrap().bodies[0]
            .orbital_slots
            .as_ref()
            .unwrap()
            .used,
        3
    );
    assert!(
        !g.preview(PLAYER, upgrade(Kind::SensorArray))
            .unwrap()
            .enabled
    );
    g.advance_ticks(30);
    issue(&mut g, PLAYER, upgrade(Kind::DefenseLattice));
    for b in &g.frame(PLAYER, 0).unwrap().bodies {
        if let Some(rows) = &b.infrastructure {
            for i in rows {
                if let Some(o) = &i.upgrade {
                    assert!(o.enabled || o.reason.is_some());
                }
            }
        }
    }
}
#[test]
fn mixed_queue_caps_refunds_and_reinforcement_count_units_once() {
    let mut g = game();
    let before = g.frame(PLAYER, 0).unwrap();
    let build = |unit, count| Command::BuildUnit {
        body: 1,
        unit,
        count,
    };
    let over = g.preview(PLAYER, build(Warship, 9)).unwrap();
    assert!(!over.enabled);
    issue(&mut g, PLAYER, build(Warship, 2));
    assert_eq!(
        g.preview(PLAYER, build(GroundForce, 1)).unwrap().ticks,
        Some(75)
    );
    issue(&mut g, PLAYER, build(GroundForce, 1));
    issue(
        &mut g,
        PLAYER,
        Command::CancelUnits {
            body: 1,
            unit: Warship,
        },
    );
    let f = g.frame(PLAYER, 0).unwrap();
    let u = &f.bodies[0].units.as_ref().unwrap()[0];
    assert_eq!(
        (
            u.queued,
            u.supported.used,
            u.supported.total,
            u.remaining_ticks
        ),
        (1, 1, 8, Some(28))
    );
    assert_eq!(before.stockpiles.common - f.stockpiles.common, 135 + 85);
    assert!(
        g.issue_frame_command(
            PLAYER,
            Command::CancelUnits {
                body: 1,
                unit: Warship
            }
        )
        .is_err()
    );
    g.advance_ticks(47);
    assert_eq!(
        g.frame(PLAYER, 0).unwrap().bodies[0].forces,
        Some(forces(1, 1))
    );
    assert!(!g.preview(PLAYER, fleet(1, 3, 0, 1)).unwrap().enabled);
    issue(&mut g, PLAYER, fleet(1, 3, 1, 1));
    let f = g.frame(PLAYER, 0).unwrap();
    assert_eq!(f.transits[0].forces, Some(forces(1, 1)));
    assert_eq!(f.bodies[0].units.as_ref().unwrap()[0].supported.used, 1);
    roundtrip(&g, 80);
    g.advance_ticks(80);
    assert_eq!(
        g.frame(PLAYER, 0).unwrap().bodies[2].forces,
        Some(forces(1, 1))
    );
}
fn arm(g: GameSession, world: usize, f: Forces) -> GameSession {
    let mut s = g.snapshot();
    s.state.locations[world].military.forces = f;
    GameSession::from_snapshot(s)
}
#[test]
fn combat_forecast_matches_orbit_landing_losses_hold_damage_and_both_outcomes() {
    let mut s = arm(arm(game(), 0, forces(5, 6)), 1, forces(2, 2)).snapshot();
    s.state.locations[1]
        .infrastructure
        .push(facility(Kind::DefenseLattice, 1));
    let mut g = GameSession::from_snapshot(s);
    let c = fleet(1, 2, 5, 6);
    let before = g.state_hash();
    let preview = g.preview(PLAYER, c.clone()).unwrap();
    assert_eq!(before, g.state_hash());
    let plan = preview.forecast.unwrap().battle().unwrap();
    let orbit = plan.orbit.unwrap();
    let ground = plan.surface.unwrap();
    assert_eq!(
        (
            orbit.attack,
            orbit.defence,
            orbit.attacker_losses,
            orbit.defender_losses
        ),
        (50, 42, forces(2, 0), forces(2, 0))
    );
    assert_eq!(
        (
            ground.attack,
            ground.defence,
            ground.attacker_losses,
            ground.defender_losses
        ),
        (72, 50, forces(0, 2), forces(0, 2))
    );
    arrival(&mut g, PLAYER, c);
    let f = g.frame(ENEMY, 0).unwrap();
    let b = &f.bodies[1];
    assert_eq!(b.connected, Some(false));
    let contest = b.contest.as_ref().unwrap();
    assert_eq!(contest.remaining_ticks, Some(132));
    assert_eq!(contest.forces, Some(forces(3, 4)));
    roundtrip(&g, 75);
    g.advance_ticks(132);
    let f = g.frame(PLAYER, 0).unwrap();
    assert_eq!(f.bodies[1].forces, Some(forces(3, 4)));
    assert_eq!(f.bodies[1].pacifying_ticks, Some(90));
    assert_eq!(f.rival.unwrap().collapse.unwrap().remaining_ticks, 220);
    for i in f.bodies[1]
        .infrastructure
        .as_ref()
        .unwrap()
        .iter()
        .filter(|i| i.level > 0)
    {
        assert_eq!(
            i.condition.as_deref(),
            Some(if i.kind == "defense_lattice" {
                "offline"
            } else {
                "degraded"
            })
        );
    }
    roundtrip(&g, 130);
    g.advance_ticks(220);
    for (p, winner) in [(PLAYER, Owner::You), (ENEMY, Owner::Rival)] {
        let o = g.frame(p, 0).unwrap().r#match.outcome.unwrap();
        assert_eq!((o.winner, o.path.as_str()), (winner, "conquest"));
    }
}
#[test]
fn orbit_ties_destroy_attackers_landing_failure_holds_relay_until_withdrawal() {
    let mut s = arm(arm(game(), 0, forces(3, 2)), 1, forces(1, 2));
    let c = fleet(1, 2, 1, 1);
    let o = s
        .preview(PLAYER, c.clone())
        .unwrap()
        .forecast
        .unwrap()
        .battle()
        .unwrap()
        .orbit
        .unwrap();
    assert!(!o.attacker_wins);
    assert_eq!(o.attacker_losses, forces(1, 1));
    arrival(&mut s, PLAYER, c);
    assert!(s.state().locations[1].military.siege.is_none());
    let c = fleet(1, 2, 2, 1);
    let plan = s
        .preview(PLAYER, c.clone())
        .unwrap()
        .forecast
        .unwrap()
        .battle()
        .unwrap();
    assert_eq!(plan.result, ResultStage::RepelledOnSurface);
    arrival(&mut s, PLAYER, c);
    let f = s.frame(ENEMY, 0).unwrap();
    let b = &f.bodies[1];
    assert_eq!(b.relay.as_ref().unwrap().status, "cut");
    assert_eq!(b.contest.as_ref().unwrap().stage, "blockade");
    assert_eq!(b.connected, Some(false));
    roundtrip(&s, 100);
    arrival(&mut s, PLAYER, fleet(2, 1, 2, 0));
    assert_eq!(s.frame(ENEMY, 0).unwrap().bodies[1].connected, Some(true));
}
#[test]
fn a_relieving_fleet_wins_both_stages_or_strands_the_occupiers() {
    let mut g = arm(arm(game(), 0, forces(2, 4)), 4, forces(4, 7));
    arrival(&mut g, PLAYER, fleet(1, 2, 2, 4));
    let f = g.frame(ENEMY, 0).unwrap();
    let occupy = f.bodies[1].contest.as_ref().unwrap();
    assert_eq!(occupy.stage, "hold");
    let mut partial = g.clone();
    let quote = partial
        .preview(ENEMY, fleet(5, 2, 3, 0))
        .unwrap()
        .forecast
        .unwrap()
        .battle()
        .unwrap();
    assert_eq!(
        quote.result,
        starforge_core::war::ResultStage::BlockadeBroken
    );
    arrival(&mut partial, ENEMY, fleet(5, 2, 3, 0));
    let after = partial.frame(ENEMY, 0).unwrap();
    assert_eq!(after.bodies[1].connected, Some(true));
    let held = after.bodies[1].contest.as_ref().unwrap().remaining_ticks;
    partial.advance_ticks(200);
    assert_eq!(
        partial.frame(ENEMY, 0).unwrap().bodies[1]
            .contest
            .as_ref()
            .unwrap()
            .remaining_ticks,
        held
    );
    let quote = g
        .preview(ENEMY, fleet(5, 2, 4, 7))
        .unwrap()
        .forecast
        .unwrap()
        .battle()
        .unwrap();
    assert_eq!(quote.result, starforge_core::war::ResultStage::Relieved);
    arrival(&mut g, ENEMY, fleet(5, 2, 4, 7));
    let f = g.frame(ENEMY, 0).unwrap();
    assert!(f.bodies[1].contest.is_none());
    assert!(f.events.iter().any(|e| e.kind == "occupation_broken"));
    assert_eq!(f.bodies[1].connected, Some(true));
}
#[test]
fn stale_survey_does_not_see_new_units_or_raid_defence_and_contacts_use_stable_ids() {
    let mut s = arm(game(), 0, forces(4, 4)).snapshot();
    s.config.balance.skirmish.as_mut().unwrap().sensor_radius = 120;
    s.state.players[0]
        .visibility
        .surveyed_location_ids
        .retain(|id| *id != 2);
    let mut g = GameSession::from_snapshot(s);
    arrival(&mut g, PLAYER, Command::Survey { target: 2 });
    g.advance_tick();
    let old = g.frame(PLAYER, 0).unwrap().bodies[1]
        .assault
        .clone()
        .unwrap();
    assert!(old.forecast.as_ref().unwrap().stale);
    let mut s = g.snapshot();
    s.state.locations[1].military.forces = forces(2, 3);
    s.state.locations[1]
        .infrastructure
        .push(facility(Kind::DefenseLattice, 2));
    let mut g = GameSession::from_snapshot(s);
    let distant = g.frame(PLAYER, 0).unwrap();
    assert_eq!(distant.bodies[1].assault.as_ref(), Some(&old));
    assert_eq!(distant.bodies[1].raid.as_ref().unwrap().defence, Some(0));
    issue(&mut g, ENEMY, fleet(2, 1, 1, 1));
    assert!(g.frame(PLAYER, 0).unwrap().transits.is_empty());
    let mut seen = None;
    for _ in 0..200 {
        g.advance_tick();
        let f = g.frame(PLAYER, 0).unwrap();
        if let Some(t) = f.transits.iter().find(|t| t.kind == "fleet") {
            assert_eq!(t.forces, Some(forces(1, 1)));
            assert_eq!(*seen.get_or_insert(t.id), t.id);
        }
    }
    let f = g.frame(PLAYER, 0).unwrap();
    let contact = seen.unwrap();
    assert_eq!(
        f.events
            .iter()
            .filter(|e| e.transit == Some(contact)
                && matches!(e.kind.as_str(), "rival_incoming" | "rival_fleet_sighted"))
            .count(),
        1
    );
    arrival(&mut g, PLAYER, Command::Survey { target: 2 });
    let b = &g.frame(PLAYER, 0).unwrap().bodies[1];
    assert_eq!(b.forces, Some(forces(1, 2)));
    assert_eq!(b.raid.as_ref().unwrap().defence, Some(54));
    arrival(&mut g, PLAYER, Command::Raid { target: 2 });
    assert!(
        g.frame(PLAYER, 0)
            .unwrap()
            .events
            .iter()
            .any(|e| e.kind == "raid_repelled")
    );
}
#[test]
fn relocation_advice_prefers_distance_from_known_forces_then_development() {
    let mut s = game().snapshot();
    s.state.players[0].collapse = starforge_core::CommandCollapseState::Collapsing {
        ticks_remaining: 150,
    };
    s.state.locations[0].controller = Some(ENEMY);
    s.state.locations[4].controller = Some(PLAYER);
    for (i, radius) in [(0, 500), (2, 510), (4, 800)] {
        let orbit = s.state.locations[i].orbit.as_mut().unwrap();
        orbit.parent = None;
        orbit.radius = radius;
        orbit.phase_mdeg = 0;
    }
    s.state.locations[2]
        .infrastructure
        .push(facility(Kind::MilitaryWorks, 1));
    for (ships, expected) in [(0, 3), (2, 5)] {
        s.state.locations[0].military.forces = forces(ships, 0);
        let g = GameSession::from_snapshot(s.clone());
        assert_eq!(
            g.frame(PLAYER, 0).unwrap().collapse.unwrap().suggested,
            Some(expected)
        );
    }
}

#[test]
fn retaking_or_relocating_ends_collapse_and_a_winning_run_resolves_first() {
    let mut g = arm(arm(game(), 0, forces(2, 4)), 4, forces(5, 8));
    arrival(&mut g, PLAYER, fleet(1, 2, 2, 4));
    g.advance_ticks(132);
    let mut relocation = g.clone();
    issue(&mut relocation, ENEMY, Command::RelocateCapital { body: 5 });
    relocation.advance_ticks(87);
    assert!(relocation.frame(ENEMY, 0).unwrap().collapse.is_some());
    relocation.advance_tick();
    let f = relocation.frame(ENEMY, 0).unwrap();
    assert!(f.collapse.is_none() && f.bodies[4].is_capital);
    let mut won = g.snapshot();
    let p = &mut won.state.players[1];
    p.collapse = starforge_core::CommandCollapseState::Collapsing { ticks_remaining: 1 };
    let req = won.config.balance.training_tiers.get_mut(&3).unwrap();
    req.required_throughput = 1;
    req.minimum_worlds = 1;
    p.training = Some(starforge_core::TrainingRunState {
        exposure_used: false,
        target_tier: 3,
        progress_ticks: 154,
        required_ticks: 155,
        required_training_throughput: 1,
        ascension_site_location_id: None,
        stalled: false,
    });
    let mut wins = GameSession::from_snapshot(won);
    wins.advance_tick();
    let o = wins.frame(PLAYER, 0).unwrap().r#match.outcome.unwrap();
    assert_eq!((o.winner, o.path.as_str()), (Owner::Rival, "model"));
    arrival(&mut g, ENEMY, fleet(5, 2, 5, 8));
    g.advance_ticks(1);
    let f = g.frame(ENEMY, 0).unwrap();
    assert!(f.collapse.is_none() && f.bodies[1].is_capital);
}
#[test]
fn dispatch_golden_keys_include_preview_units_and_public_winning_run() {
    for mode in ["opening", "skirmish", "full"] {
        let mut sim = Simulator::default();
        let call = |s: &mut Simulator, r: Value| s.dispatch(r.to_string().as_bytes());
        assert_eq!(
            call(
                &mut sim,
                json!({"op":"new_game","seed":9,"mode":mode,"rival":"aggressor"})
            )["ok"],
            true
        );
        let f = call(&mut sim, json!({"op":"frame","events_from":0}))["frame"].clone();
        assert_eq!(
            f["path"].as_array().unwrap().last().unwrap()["tier"],
            f["match"]["winning_tier"]
        );
        for k in [
            "forces",
            "units",
            "contest",
            "relocate",
            "is_capital",
            "orbital_slots",
            "pacifying_ticks",
        ] {
            assert!(f["bodies"][0].get(k).is_some());
        }
        for c in [
            json!({"type":"build_unit","body":1,"unit":"warship","count":1}),
            json!({"type":"cancel_units","body":1,"unit":"warship"}),
            json!({"type":"send_fleet","origin":1,"target":2,"ships":1,"troops":0}),
            json!({"type":"relocate_capital","body":1}),
        ] {
            let quote = call(&mut sim, json!({"op":"preview","command":c}));
            super::tests::keys(&quote["preview"], "cost enabled forecast reason ticks");
            assert_eq!(quote["preview"]["enabled"], false);
            assert_eq!(
                call(&mut sim, json!({"op":"command","command":c}))["ok"],
                false
            );
        }
        if mode != "opening" {
            assert_eq!(f["rival"]["personality"], "aggressor");
        }
    }
    let mut s = game().snapshot();
    s.state.players[0].visibility.surveyed_location_ids.clear();
    s.state.players[1].training = Some(starforge_core::TrainingRunState {
        exposure_used: false,
        target_tier: 3,
        progress_ticks: 37,
        required_ticks: 155,
        required_training_throughput: 540,
        ascension_site_location_id: None,
        stalled: false,
    });
    let g = GameSession::from_snapshot(s);
    let f = g.frame(PLAYER, 0).unwrap();
    let run = f.rival.unwrap().training.unwrap();
    assert_eq!(
        (run.progress_ticks, run.required_ticks),
        (Some(37), Some(155))
    );
    assert!(run.stalled.is_some());
    let val = serde_json::to_value(f.bodies[0].units.as_ref().unwrap().first().unwrap()).unwrap();
    super::tests::keys(
        &val,
        "unit name cost ticks strength enabled reason queued remaining_ticks supported",
    );
    super::tests::keys(&val["supported"], "used total");
}

#[test]
fn orbital_output_sensor_coverage_and_support_shut_down_under_a_blockade() {
    let g = game();
    let base = g.frame(PLAYER, 0).unwrap();
    let mut s = g.snapshot();
    let l = &mut s.state.locations[0];
    l.infrastructure.extend([
        facility(Kind::SensorArray, 2),
        facility(Kind::HarvestPlatform, 1),
        facility(Kind::ComputePlatform, 2),
    ]);
    let mut armed = GameSession::from_snapshot(s);
    let online = armed.frame(PLAYER, 0).unwrap();
    let home = &online.bodies[0];
    assert_eq!(
        home.sensor_radius.unwrap() - base.bodies[0].sensor_radius.unwrap(),
        190
    );
    assert_eq!(online.compute.capacity - base.compute.capacity, 76);
    assert_eq!(online.income.common - base.income.common, 2);
    assert_eq!(online.income.volatiles - base.income.volatiles, 2);
    issue(
        &mut armed,
        PLAYER,
        Command::BuildUnit {
            body: 1,
            unit: Warship,
            count: 1,
        },
    );
    let mut s = armed.snapshot();
    s.state.locations[0].military.siege = Some(starforge_core::war::Siege {
        hold_ticks: None,
        attacker: ENEMY,
        forces: forces(1, 0),
        capture_at: None,
    });
    let mut g = GameSession::from_snapshot(s);
    let b = &g.frame(PLAYER, 0).unwrap().bodies[0];
    assert_eq!(b.sensor_radius, base.bodies[0].sensor_radius);
    assert_eq!(b.connected, Some(false));
    let before = &b.units.as_ref().unwrap()[0];
    assert_eq!(before.supported.total, 8);
    g.advance_ticks(50);
    assert_eq!(
        g.frame(PLAYER, 0).unwrap().bodies[0]
            .units
            .as_ref()
            .unwrap()[0]
            .remaining_ticks,
        None
    );
    arrival(&mut g, ENEMY, fleet(1, 2, 1, 0));
    g.advance_ticks(28);
    assert_eq!(
        g.frame(PLAYER, 0).unwrap().bodies[0].forces,
        Some(forces(1, 0))
    );
}

#[test]
fn loss_of_last_world_resolves_immediately_and_forecast_shapes_match_the_wire() {
    let mut s = arm(game(), 0, forces(3, 5)).snapshot();
    s.state.locations[4].controller = None;
    s.state.locations[4].territory = TerritoryState::Neutral;
    s.state.locations[1]
        .infrastructure
        .push(facility(Kind::DefenseLattice, 1));
    let mut g = GameSession::from_snapshot(s);
    let c = fleet(1, 2, 3, 5);
    let q = serde_json::to_value(g.preview(PLAYER, c.clone()).unwrap()).unwrap();
    let keys = super::tests::keys;
    keys(
        &q["forecast"],
        "cut_ticks orbit surface result hold_ticks summary stale",
    );
    keys(
        &q["forecast"]["orbit"],
        "defence_known attack defence attacker_wins attacker_losses defender_losses",
    );
    keys(&q["forecast"]["surface"]["attacker_losses"], "ships troops");
    arrival(&mut g, PLAYER, c);
    let f = serde_json::to_value(g.frame(ENEMY, 0).unwrap()).unwrap();
    keys(
        &f["bodies"][1]["contest"],
        "hold_ticks attacker_id attacker stage remaining_ticks forces",
    );
    keys(&f["bodies"][1]["orbital_slots"], "used total");
    keys(
        &f["path"][0],
        "tier name kind required_throughput required_ticks required_worlds cost requirements",
    );
    g.advance_ticks(132);
    assert_eq!(
        g.frame(ENEMY, 0).unwrap().r#match.outcome.unwrap().path,
        "conquest"
    );
}

#[test]
fn warning_from_base_sensors_and_one_array_across_close_and_distant_launches() {
    // Each row shares geometry and orders. The old profile uses probe range with no mustering.
    for capital in [true, false] {
        let mut samples = [Vec::new(), Vec::new(), Vec::new()];
        for seed in 0..32 {
            let mut base = new_game(seed, MatchMode::Skirmish).unwrap().snapshot();
            base.config
                .balance
                .skirmish
                .as_mut()
                .unwrap()
                .bot_players
                .clear();
            base.state.tick_id = starforge_core::TickId(seed * 19);
            let target = if capital {
                1
            } else if seed % 2 == 0 {
                3
            } else {
                7
            };
            if !capital {
                base.state.locations[target as usize - 1].controller = Some(PLAYER);
                base.state.locations[target as usize - 1].territory = TerritoryState::Owned;
            }
            let origin = match seed % 4 {
                0 => 2,
                1 => 5,
                2 => 8 + seed as u32 % 6,
                _ if capital => 3,
                _ => 2,
            };
            base.state.locations[origin as usize - 1].controller = Some(ENEMY);
            base.state.locations[origin as usize - 1].territory = TerritoryState::Owned;
            base.state.locations[origin as usize - 1].military.forces = forces(2, 2);
            base.state.players[1].visibility.mark_surveyed(target);
            for (profile, results) in samples.iter_mut().enumerate() {
                let mut s = base.clone();
                if profile == 0 {
                    let w = s
                        .config
                        .balance
                        .skirmish
                        .as_mut()
                        .unwrap()
                        .war
                        .as_mut()
                        .unwrap();
                    w.fleet_signature = 1;
                    w.attack_warning = 0;
                } else if profile == 2 {
                    s.state.locations[target as usize - 1]
                        .infrastructure
                        .push(facility(Kind::SensorArray, 1));
                }
                let mut g = GameSession::from_snapshot(s);
                issue(&mut g, ENEMY, fleet(origin, target, 2, 2));
                let eta = g.state().transits[0].eta_tick.0;
                g.advance_ticks((eta - g.current_tick().0) as u32);
                let warning = g
                    .frame(PLAYER, 0)
                    .unwrap()
                    .events
                    .into_iter()
                    .find(|e| e.kind == "rival_incoming" && e.body == Some(target))
                    .unwrap();
                results.push(eta - warning.tick);
            }
        }
        for list in &mut samples {
            list.sort_unstable();
        }
        let summary = samples.map(|v| (v[0], (v[15] + v[16]) as f32 / 2., v[31]));
        println!("Capital {capital}, min/median/max for old, current, array: {summary:?}");
        assert!(summary[1].1 >= 60. && summary[2].1 > summary[1].1);
        if capital {
            assert!(summary[1].0 >= 40);
        }
    }
}

#[test]
fn unobserved_old_save_and_refreshed_surveys_report_their_age() {
    let mut snap = arm(game(), 0, forces(2, 3)).snapshot();
    snap.config.balance.skirmish.as_mut().unwrap().sensor_radius = 120;
    snap.state.players[0].visibility.surveys.remove(&2);
    let g = GameSession::from_snapshot(snap);
    let f = g.frame(PLAYER, 0).unwrap();
    assert!(f.bodies[1].defence.is_none() && f.bodies[1].intel_tick.is_none());
    let unknown = g
        .preview(PLAYER, fleet(1, 2, 2, 3))
        .unwrap()
        .forecast
        .unwrap()
        .battle()
        .unwrap();
    assert_eq!(unknown.result, ResultStage::Unknown);
    assert!(!unknown.stale && !unknown.orbit.unwrap().defence_known);
    // A save can remember who held a world without a timestamped defence observation.
    let mut snap = arm(game(), 0, forces(2, 3)).snapshot();
    snap.config.balance.skirmish.as_mut().unwrap().sensor_radius = 120;
    snap.state.players[0]
        .visibility
        .surveys
        .get_mut(&2)
        .unwrap()
        .observed_tick = None;
    let mut g = GameSession::from_snapshot(snap);
    let f = g.frame(PLAYER, 0).unwrap();
    let b = &f.bodies[1];
    assert!(b.assault.is_none() && b.raid.is_none() && b.defence.is_none());
    for order in [Command::Assault { target: 2 }, Command::Raid { target: 2 }] {
        let forecast = g
            .preview(PLAYER, order)
            .unwrap()
            .forecast
            .unwrap()
            .battle()
            .unwrap();
        assert!(!forecast.orbit.unwrap().defence_known);
    }
    arrival(&mut g, PLAYER, Command::Survey { target: 2 });
    let seen = g.current_tick().0;
    g.advance_ticks(5);
    let f = g.frame(PLAYER, 0).unwrap();
    assert_eq!(f.bodies[1].intel_tick, Some(seen));
    assert_eq!(f.bodies[0].intel_tick, Some(f.tick));
    assert!(f.bodies[1].defence.is_some());
}

#[test]
fn an_isolated_relocation_destination_spends_only_its_local_stock() {
    let mut snap = game().snapshot();
    snap.state.locations[2].relay_status = RelayStatus::Disconnected;
    snap.state.locations[2].stockpiles = snap.config.balance.war().unwrap().relocate_cost.clone();
    let mut g = GameSession::from_snapshot(snap);
    let before = g.frame(PLAYER, 0).unwrap();
    assert_eq!(before.bodies[2].connected, Some(false));
    assert!(before.bodies[2].relocate.as_ref().unwrap().enabled);
    issue(&mut g, PLAYER, Command::RelocateCapital { body: 3 });
    let after = g.frame(PLAYER, 0).unwrap();
    assert_eq!(before.stockpiles, after.stockpiles);
    assert_eq!(after.bodies[2].local_stock.as_ref().unwrap().common, 0);
    assert_eq!(after.relocation.unwrap().destination, 3);
}

#[test]
fn battle_contacts_and_withdrawals_are_relative_to_each_participant() {
    let mut g = arm(game(), 0, forces(4, 7));
    issue(&mut g, PLAYER, fleet(1, 2, 4, 7));
    let first = g.frame(PLAYER, 0).unwrap().transits[0].clone();
    let second = g.frame(ENEMY, 0).unwrap().transits[0].clone();
    g.advance_ticks(first.arrive_tick as u32);
    let siege = g.frame(ENEMY, 0).unwrap().bodies[1]
        .contest
        .clone()
        .unwrap();
    for (viewer, flight, tone) in [(PLAYER, first, "good"), (ENEMY, second, "bad")] {
        let f = g.frame(viewer, 0).unwrap();
        assert_eq!(
            f.bodies[1].contest.as_ref().unwrap().hold_ticks,
            Some(g.config().balance.war().unwrap().capital_hold)
        );
        for kind in [
            "fleet_arrived",
            "orbit_won",
            "landing_won",
            "occupation_started",
        ] {
            let event = f.events.iter().find(|e| e.kind == kind).unwrap();
            assert_eq!(event.transit, Some(flight.id));
            assert_eq!(
                (event.actor_id, event.target_id),
                (Some(PLAYER), Some(ENEMY))
            );
            if kind != "fleet_arrived" {
                assert_eq!(event.tone, tone);
            }
        }
    }
    let troops = siege.forces.unwrap();
    issue(&mut g, PLAYER, fleet(2, 1, troops.ships, troops.troops));
    for (viewer, tone) in [(PLAYER, "bad"), (ENEMY, "good")] {
        let f = g.frame(viewer, 0).unwrap();
        let e = f
            .events
            .iter()
            .find(|e| e.kind == "siege_withdrawn")
            .unwrap();
        assert_eq!(
            (e.actor_id, e.target_id, e.tone.as_str()),
            (Some(PLAYER), Some(ENEMY), tone)
        );
        assert!(!f.events.iter().any(|e| e.kind == "occupation_broken"));
    }
}
