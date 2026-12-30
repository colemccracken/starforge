//! Deterministic engagements from both seats through the same commands as the browser.
use super::*;
use starforge_core::{
    InfrastructureCondition as Condition, InfrastructureKind as Kind,
    InfrastructureState as Building, RelayStatus, ResourceStockpiles, TerritoryState,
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
    game_in(MatchMode::Skirmish)
}
fn game_in(mode: MatchMode) -> GameSession {
    let mut s = new_game(42, mode).unwrap().snapshot();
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
    s.state.locations[0]
        .infrastructure
        .push(facility(Kind::MilitaryWorks, 2));
    for i in [0, 1] {
        s.state.locations[i]
            .infrastructure
            .push(facility(Kind::ShipyardRing, 2));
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
    let dest = if let Command::SendFleet { target, .. } = c {
        Some(target)
    } else {
        None
    };
    let eta = g.preview(p, c.clone()).unwrap().ticks.unwrap();
    issue(g, p, c);
    g.advance_ticks(eta);
    if let Some(target) = dest {
        while let Some(e) = g
            .frame(p, usize::MAX)
            .unwrap()
            .bodies
            .iter()
            .find(|b| b.id == target)
            .and_then(|b| b.contest.as_ref()?.engagement.as_ref())
        {
            g.advance_ticks(e.next_round_ticks);
        }
    }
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
fn orbital_slots_and_local_troops_follow_the_age_gates() {
    let mut s = game().snapshot();
    s.state.locations[0].orbital_slots = 1;
    s.state.locations[0]
        .infrastructure
        .retain(|i| !i.kind.orbital() && i.kind != Kind::MilitaryWorks);
    s.state.players[0].model_tier = 1;
    let mut g = GameSession::from_snapshot(s);
    let upgrade = |k| Command::Upgrade { body: 1, infra: k };
    for k in [
        Kind::ShipyardRing,
        Kind::ComputePlatform,
        Kind::DefenseLattice,
        Kind::SolarArray,
    ] {
        assert!(!g.preview(PLAYER, upgrade(k)).unwrap().enabled);
    }
    issue(&mut g, PLAYER, upgrade(Kind::MilitaryWorks));
    g.advance_ticks(6);
    issue(
        &mut g,
        PLAYER,
        Command::BuildUnit {
            body: 1,
            unit: starforge_core::war::UnitKind::GroundForce,
            count: 1,
        },
    );
    g.advance_ticks(19);
    assert_eq!(g.state().locations[0].military.forces.troops, 1);
    assert!(!g.preview(PLAYER, fleet(1, 3, 1, 1)).unwrap().enabled);
    let mut s = g.snapshot();
    s.state.players[0].model_tier = 2;
    let mut g = GameSession::from_snapshot(s);
    issue(&mut g, PLAYER, upgrade(Kind::DefenseLattice));
    assert_eq!(
        g.frame(PLAYER, 0).unwrap().bodies[0]
            .orbital_slots
            .as_ref()
            .unwrap()
            .used,
        1
    );
    assert!(
        !g.preview(PLAYER, upgrade(Kind::SolarArray))
            .unwrap()
            .enabled
    );
    g.advance_ticks(30);
    assert_eq!(
        g.state().locations[0].working_level(Kind::DefenseLattice),
        2
    );
    assert!(
        !g.preview(PLAYER, upgrade(Kind::DefenseLattice))
            .unwrap()
            .enabled
    );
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
fn colony_landing_transfers_control_and_starts_recovery_on_the_winning_tick() {
    for mode in [MatchMode::Skirmish, MatchMode::Full] {
        let mut g = arm(arm(game_in(mode), 0, forces(6, 6)), 4, forces(1, 1));
        let command = fleet(1, 5, 6, 6);
        let plan = g
            .preview(PLAYER, command.clone())
            .unwrap()
            .forecast
            .unwrap()
            .battle()
            .unwrap();
        assert_eq!(plan.result, ResultStage::Capture);
        assert_eq!(plan.hold_ticks, None);
        arrival(&mut g, PLAYER, command);
        let f = g.frame(PLAYER, 0).unwrap();
        let b = &f.bodies[4];
        assert_eq!(g.state().locations[4].controller, Some(PLAYER));
        assert!(b.contest.is_none());
        assert_eq!(b.connected, Some(true));
        assert_eq!(b.pacifying_ticks, Some(90));
        assert!(b.forces.unwrap().troops > 0);
        assert!(!f.players[1].defeated);
        assert!(!f.events.iter().any(|e| e.kind == "occupation_started"));
        for kind in ["landing_won", "world_captured"] {
            assert!(f.events.iter().any(|e| e.kind == kind && e.tick == f.tick));
        }
        roundtrip(&g, 89);
        g.advance_ticks(89);
        assert_eq!(
            g.frame(PLAYER, 0).unwrap().bodies[4].pacifying_ticks,
            Some(1)
        );
        g.advance_ticks(1);
        assert_eq!(g.frame(PLAYER, 0).unwrap().bodies[4].pacifying_ticks, None);
    }
}

#[test]
fn swarm_tactics_shortens_the_forecast_and_actual_occupation() {
    use starforge_core::mind::Track;
    for (level, ticks) in [(3, 80), (4, 40)] {
        let mut snap = arm(arm(game(), 0, forces(3, 3)), 1, forces(0, 0)).snapshot();
        let p = &mut snap.state.players[0];
        p.model_tier = 4;
        p.research.levels.insert(Track::Military, level);
        snap.config.balance.mind = new_game(42, MatchMode::Full)
            .unwrap()
            .snapshot()
            .config
            .balance
            .mind;
        let mut g = GameSession::from_snapshot(snap);
        let command = fleet(1, 2, 3, 3);
        let plan = g
            .preview(PLAYER, command.clone())
            .unwrap()
            .forecast
            .unwrap()
            .battle()
            .unwrap();
        assert_eq!(plan.hold_ticks, Some(ticks));
        arrival(&mut g, PLAYER, command);
        let frame = g.frame(ENEMY, 0).unwrap();
        assert_eq!(
            frame.bodies[1].contest.as_ref().unwrap().remaining_ticks,
            Some(u64::from(ticks))
        );
        g.advance_ticks(ticks);
        assert_eq!(g.state().locations[1].controller, Some(PLAYER));
    }
}

#[test]
fn combat_forecast_matches_orbit_landing_losses_hold_damage_and_both_outcomes() {
    let mut s = arm(arm(game(), 0, forces(8, 6)), 1, forces(2, 2)).snapshot();
    s.state.locations[1]
        .infrastructure
        .push(facility(Kind::DefenseLattice, 2));
    let mut g = GameSession::from_snapshot(s);
    let c = fleet(1, 2, 8, 6);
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
        (80, 64, forces(2, 0), forces(2, 0))
    );
    assert_eq!(
        (
            ground.attack,
            ground.defence,
            ground.attacker_losses,
            ground.defender_losses
        ),
        (72, 24, forces(0, 0), forces(0, 2))
    );
    arrival(&mut g, PLAYER, c);
    let f = g.frame(ENEMY, 0).unwrap();
    let b = &f.bodies[1];
    assert_eq!(b.connected, Some(false));
    let contest = b.contest.as_ref().unwrap();
    let hold = g.config().balance.war().unwrap().hold;
    assert_eq!(contest.remaining_ticks, Some(u64::from(hold)));
    assert_eq!(contest.forces, Some(forces(6, 6)));
    roundtrip(&g, 75);
    g.advance_ticks(hold);
    let f = g.frame(PLAYER, 0).unwrap();
    assert_eq!(f.bodies[1].forces, Some(forces(6, 6)));
    assert_eq!(f.bodies[1].pacifying_ticks, Some(90));
    assert!(f.players[1].defeated);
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
    assert_eq!(g.victory_path(), Some("conquest"));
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
            "orbital_slots",
            "pacifying_ticks",
        ] {
            assert!(f["bodies"][0].get(k).is_some());
        }
        for c in [
            json!({"type":"build_unit","body":1,"unit":"warship","count":1}),
            json!({"type":"cancel_units","body":1,"unit":"warship"}),
            json!({"type":"send_fleet","origin":1,"target":2,"ships":1,"troops":0}),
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
fn solar_array_quotes_match_completion_and_leave_mining_alone() {
    let mut snap = game().snapshot();
    snap.state.players[0].model_tier = 4;
    let mut g = GameSession::from_snapshot(snap);
    for level in 2..=4 {
        let before = g.frame(PLAYER, 0).unwrap();
        let solar = before.bodies[0]
            .infrastructure
            .as_ref()
            .unwrap()
            .iter()
            .find(|i| i.kind == "solar_array")
            .unwrap();
        let quote = solar.effect.as_ref().unwrap();
        assert_eq!(quote.next - quote.current, if level == 2 { 76 } else { 38 });
        issue(
            &mut g,
            PLAYER,
            Command::Upgrade {
                body: 1,
                infra: Kind::SolarArray,
            },
        );
        g.advance_ticks(solar.upgrade.as_ref().unwrap().ticks);
        assert_eq!(
            g.state().locations[0].working_level(Kind::SolarArray),
            level
        );
        let after = g.frame(PLAYER, 0).unwrap();
        assert_eq!(after.bodies[0].output.as_ref().unwrap().energy, quote.next);
        assert_eq!(before.income, after.income);
    }
}

#[test]
fn orbital_output_sensor_coverage_and_support_shut_down_under_a_blockade() {
    let g = game();
    let base = g.frame(PLAYER, 0).unwrap();
    let mut s = g.snapshot();
    let l = &mut s.state.locations[0];
    l.infrastructure.extend([
        facility(Kind::SolarArray, 2),
        facility(Kind::ComputePlatform, 2),
    ]);
    let mut armed = GameSession::from_snapshot(s);
    let online = armed.frame(PLAYER, 0).unwrap();
    let home = &online.bodies[0];
    assert_eq!(
        home.sensor_radius.unwrap() - base.bodies[0].sensor_radius.unwrap(),
        0
    );
    assert_eq!(online.compute.capacity - base.compute.capacity, 76);
    assert_eq!(online.compute.energy - base.compute.energy, 76);
    assert_eq!(online.income, base.income);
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
        landing_deferred: false,
        hold_ticks: None,
        attacker: ENEMY,
        forces: forces(1, 0),
        capture_at: None,
    });
    let mut g = GameSession::from_snapshot(s);
    let b = &g.frame(PLAYER, 0).unwrap().bodies[0];
    assert_eq!(b.sensor_radius, base.bodies[0].sensor_radius);
    assert_eq!(
        b.output.as_ref().unwrap().energy,
        base.bodies[0].output.as_ref().unwrap().energy
    );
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
fn loss_of_homeworld_resolves_immediately_and_forecast_shapes_match_the_wire() {
    let mut s = arm(game(), 0, forces(5, 5)).snapshot();
    s.state.locations[4].controller = None;
    s.state.locations[4].territory = TerritoryState::Neutral;
    s.state.locations[1]
        .infrastructure
        .push(facility(Kind::DefenseLattice, 2));
    let mut g = GameSession::from_snapshot(s);
    let c = fleet(1, 2, 5, 5);
    let q = serde_json::to_value(g.preview(PLAYER, c.clone()).unwrap()).unwrap();
    let keys = super::tests::keys;
    keys(
        &q["forecast"],
        "cut_ticks orbit surface result hold_ticks summary stale",
    );
    keys(
        &q["forecast"]["orbit"],
        "ticks defence_known attack defence attacker_wins attacker_losses defender_losses",
    );
    keys(&q["forecast"]["surface"]["attacker_losses"], "ships troops");
    arrival(&mut g, PLAYER, c);
    let f = serde_json::to_value(g.frame(ENEMY, 0).unwrap()).unwrap();
    keys(
        &f["bodies"][1]["contest"],
        "engagement options hold_ticks attacker_id attacker stage remaining_ticks forces",
    );
    keys(&f["bodies"][1]["orbital_slots"], "used total");
    keys(
        &f["path"][0],
        "tier name kind required_throughput required_ticks required_worlds cost requirements",
    );
    g.advance_ticks(g.config().balance.war().unwrap().hold);
    assert_eq!(
        g.frame(ENEMY, 0).unwrap().r#match.outcome.unwrap().path,
        "conquest"
    );
}

#[test]
fn warning_from_base_sensors_and_defense_research_across_close_and_distant_launches() {
    // Each row shares geometry and orders. The first profile uses probe range and no guaranteed detection.
    for starting_world in [true, false] {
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
            let target = if starting_world {
                1
            } else if seed % 2 == 0 {
                3
            } else {
                7
            };
            if !starting_world {
                base.state.locations[target as usize - 1].controller = Some(PLAYER);
                base.state.locations[target as usize - 1].territory = TerritoryState::Owned;
            }
            let origin = match seed % 4 {
                0 => 2,
                1 => 5,
                2 => 8 + seed as u32 % 6,
                _ if starting_world => 3,
                _ => 2,
            };
            base.state.locations[origin as usize - 1].controller = Some(ENEMY);
            base.state.locations[origin as usize - 1].territory = TerritoryState::Owned;
            base.state.locations[origin as usize - 1].military.forces = forces(2, 2);
            base.state.players[1].model_tier = 2;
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
                    s.state.players[0].model_tier = 2;
                    s.state.players[0]
                        .research
                        .levels
                        .insert(starforge_core::mind::Track::Defense, 2);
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
                if profile != 0 {
                    assert!(eta - warning.tick >= (eta - seed * 19).min(40));
                }
                results.push(eta - warning.tick);
            }
        }
        for list in &mut samples {
            list.sort_unstable();
        }
        let summary = samples.map(|v| (v[0], (v[15] + v[16]) as f32 / 2., v[31]));
        println!(
            "Starting world {starting_world}, min/median/max for old, current, defense: {summary:?}"
        );
        assert!(summary[1].1 > summary[0].1 && summary[2].1 > summary[1].1);
        if starting_world {
            assert!(summary[1].0 < 40, "close fleets must not wait for an alert");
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
            Some(g.config().balance.war().unwrap().hold)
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

/// Arrive through an ordinary launch and stop before the first volley.
fn engage(mut g: GameSession, ships: u32, troops: u32) -> GameSession {
    issue(&mut g, PLAYER, fleet(1, 2, ships, troops));
    let eta = g
        .state()
        .transits
        .iter()
        .find(|t| t.player_id == PLAYER)
        .unwrap()
        .eta_tick
        .0;
    g.advance_ticks((eta - g.current_tick().0) as u32);
    g
}
fn engagement(g: &GameSession) -> starforge_core::war::Engagement {
    g.frame(PLAYER, usize::MAX).unwrap().bodies[1]
        .contest
        .as_ref()
        .unwrap()
        .engagement
        .clone()
        .unwrap()
}

#[test]
fn orbit_rounds_are_deterministic_and_both_sides_can_change_the_outcome() {
    use starforge_core::war::Stance;
    let mut g = engage(arm(arm(game(), 0, forces(6, 2)), 1, forces(6, 0)), 6, 2);
    let first = engagement(&g);
    assert_eq!(first.forecast.winner, "defender");
    assert!((25..=40).contains(&first.forecast.ticks));
    let defending = g.frame(ENEMY, 0).unwrap();
    let b = &defending.bodies[1];
    assert_eq!(b.connected, Some(true));
    assert_eq!(b.contest.as_ref().unwrap().stage, "orbit_battle");
    assert!(
        !b.infrastructure
            .as_ref()
            .unwrap()
            .iter()
            .find(|i| i.kind == "shipyard_ring")
            .unwrap()
            .recycle
            .as_ref()
            .unwrap()
            .enabled
    );
    assert_eq!(first.last_round, None);
    roundtrip(&g, first.forecast.ticks);
    g.advance_ticks(first.next_round_ticks);
    let steady = engagement(&g);
    assert_eq!(steady.rounds, 1);
    assert_eq!(steady.last_round.unwrap().attacker_lost, 1);
    issue(
        &mut g,
        PLAYER,
        Command::SetStance {
            body: 2,
            stance: Stance::Press,
        },
    );
    assert_eq!(engagement(&g).rounds, 1);
    assert_eq!(engagement(&g).forecast.winner, "attacker");
    let mut counter = g.clone();
    issue(
        &mut counter,
        ENEMY,
        Command::SetStance {
            body: 2,
            stance: Stance::Press,
        },
    );
    assert_eq!(engagement(&counter).forecast.winner, "defender");
    counter.advance_ticks(engagement(&counter).forecast.ticks);
    assert!(counter.state().locations[1].military.siege.is_none());
    g.advance_ticks(engagement(&g).forecast.ticks);
    assert_eq!(g.frame(ENEMY, 0).unwrap().bodies[1].connected, Some(false));
    assert!(
        g.frame(PLAYER, 0)
            .unwrap()
            .events
            .iter()
            .any(|e| e.kind == "orbit_won")
    );
}

#[test]
fn retreat_and_defender_evacuation_pay_parting_fire_and_keep_their_survivors() {
    let mut g = engage(arm(arm(game(), 0, forces(6, 3)), 1, forces(6, 2)), 6, 3);
    let mut evac = g.clone();
    issue(&mut evac, ENEMY, fleet(2, 5, 3, 1));
    let outbound = evac.state().transits.last().unwrap();
    assert_eq!(outbound.forces, Some(forces(2, 1)));
    assert_eq!(engagement(&evac).defender.units, 3);
    let cmd = Command::Retreat { body: 2 };
    assert!(!g.preview(ENEMY, cmd.clone()).unwrap().enabled);
    let option = g.frame(PLAYER, 0).unwrap().bodies[1]
        .contest
        .as_ref()
        .unwrap()
        .options
        .as_ref()
        .unwrap()
        .retreat
        .clone()
        .unwrap();
    issue(&mut g, PLAYER, cmd.clone());
    assert!(!g.preview(PLAYER, cmd).unwrap().enabled);
    let t = &g.state().transits[0];
    assert_eq!(t.depart_tick, g.current_tick());
    assert_eq!(Some(t.destination_id), option.destination);
    assert_eq!(t.forces, Some(forces(5, 3)));
    assert_eq!(g.state().locations[1].military.forces, forces(6, 2));
    let dest = t.destination_id;
    g.advance_ticks(option.ticks.unwrap());
    assert_eq!(
        g.state()
            .locations
            .iter()
            .find(|b| b.location_id == dest)
            .unwrap()
            .military
            .forces,
        forces(5, 3)
    );
}

#[test]
fn reinforcements_and_a_completed_defender_queue_enter_the_next_round() {
    let g = engage(arm(arm(game(), 0, forces(6, 0)), 1, forces(6, 0)), 6, 0);
    let mut s = g.snapshot();
    s.state.locations[1]
        .infrastructure
        .iter_mut()
        .find(|i| i.kind == Kind::ShipyardRing)
        .unwrap()
        .tier = 3;
    let now = s.state.tick_id.0;
    // Two friendly transports were already approaching from other worlds.
    for (id, origin, n) in [(PLAYER, 3, 3), (ENEMY, 5, 2)] {
        s.state.transits.push(starforge_core::TransitState {
            transit_id: 100 + u32::from(id.0),
            player_id: id,
            origin_id: origin,
            destination_id: 2,
            depart_tick: starforge_core::TickId(now - 1),
            eta_tick: starforge_core::TickId(now + 2),
            kind: starforge_core::TransitKind::Fleet,
            forces: Some(forces(n, 0)),
            force: None,
            salvo: None,
            contact_ids: Default::default(),
            warned: vec![],
        });
    }
    let mut g = GameSession::from_snapshot(s);
    issue(
        &mut g,
        ENEMY,
        Command::BuildUnit {
            body: 2,
            unit: Warship,
            count: 1,
        },
    );
    let mut s = g.snapshot();
    s.state.locations[1].military.work = 26;
    let mut g = GameSession::from_snapshot(s);
    g.advance_ticks(2);
    let e = engagement(&g);
    assert_eq!(
        (
            e.rounds,
            e.attacker.units,
            e.defender.units,
            e.next_round_ticks
        ),
        (0, 9, 9, 3)
    );
    assert_eq!(
        g.frame(ENEMY, 0)
            .unwrap()
            .events
            .iter()
            .filter(|e| e.kind == "battle_reinforced")
            .count(),
        2
    );
    g.advance_ticks(3);
    assert_eq!(engagement(&g).rounds, 1);
}

#[test]
fn site_completion_changes_the_next_landing_round_and_the_site_survives() {
    let g = engage(arm(arm(game(), 0, forces(2, 7)), 1, forces(0, 6)), 2, 7);
    assert_eq!(engagement(&g).forecast.winner, "attacker");
    let mut s = g.snapshot();
    s.state.locations[1].stockpiles = ResourceStockpiles {
        common_materials: 200,
        volatiles: 100,
        rare_materials: 100,
    };
    let mut g = GameSession::from_snapshot(s);
    issue(
        &mut g,
        ENEMY,
        Command::Upgrade {
            body: 2,
            infra: Kind::MilitaryWorks,
        },
    );
    g.advance_ticks(6);
    let e = engagement(&g);
    assert_eq!(e.rounds, 1);
    assert_eq!(e.defender.fixed, 12);
    let before = g.state().locations[1]
        .infrastructure
        .iter()
        .find(|i| i.kind == Kind::MilitaryWorks)
        .unwrap()
        .clone();
    g.advance_ticks(e.forecast.ticks);
    assert_eq!(
        g.state().locations[1]
            .infrastructure
            .iter()
            .find(|i| i.kind == Kind::MilitaryWorks)
            .unwrap()
            .tier,
        before.tier
    );
}

#[test]
fn failed_landing_waits_for_an_explicit_second_wave() {
    let mut g = arm(arm(game(), 0, forces(4, 5)), 1, forces(0, 2));
    arrival(&mut g, PLAYER, fleet(1, 2, 1, 1));
    assert!(
        g.frame(PLAYER, 0).unwrap().bodies[1]
            .contest
            .as_ref()
            .unwrap()
            .options
            .as_ref()
            .unwrap()
            .land
            .is_none()
    );
    arrival(&mut g, PLAYER, fleet(1, 2, 3, 4));
    let land = Command::Land { body: 2 };
    assert!(g.preview(PLAYER, land.clone()).unwrap().enabled);
    assert!(!g.preview(ENEMY, land.clone()).unwrap().enabled);
    issue(&mut g, PLAYER, land);
    g.advance_ticks(engagement(&g).forecast.ticks);
    assert_eq!(
        g.frame(PLAYER, 0).unwrap().bodies[1]
            .contest
            .as_ref()
            .unwrap()
            .stage,
        "hold"
    );
}

#[test]
fn bot_forecasts_press_reinforcement_and_breakoff_before_issuing_its_order() {
    use starforge_core::{config::Personality::Standard, war::Stance};
    for (ships, reserve) in [(6, 0), (5, 4), (5, 0)] {
        let g = engage(
            arm(arm(game(), 0, forces(ships, 2)), 1, forces(6, 0)),
            ships,
            2,
        );
        let mut s = g.snapshot();
        let rules = s.config.balance.skirmish.as_mut().unwrap();
        rules.bot_players = vec![PLAYER];
        rules.personalities.insert(PLAYER, Standard);
        rules.standard.reaction_ticks = 1.try_into().unwrap();
        rules.standard.defend_contacts = true;
        // One short transfer fits between volleys even from the far moon.
        s.config.balance.travel.acceleration = 2000;
        s.state.locations[2].military.forces = forces(reserve, 0);
        let mut g = GameSession::from_snapshot(s);
        g.advance_tick();
        if ships == 6 {
            assert_eq!(engagement(&g).attacker.stance, Stance::Press);
        } else if reserve > 0 {
            assert_eq!(g.state().transits[0].destination_id, 2);
            assert_eq!(g.state().transits[0].depart_tick, g.current_tick());
            g.advance_ticks(2);
            assert_eq!(engagement(&g).attacker.units, 9);
        } else {
            assert!(g.state().locations[1].military.battle.is_none());
            assert_eq!(g.state().transits[0].forces, Some(forces(4, 2)));
        }
    }
}

#[test]
fn moon_claim_reinforcement_and_invasion_share_one_immediate_intercept() {
    for mode in [MatchMode::Full, MatchMode::Skirmish] {
        let mut base = arm(game_in(mode), 0, forces(4, 3)).snapshot();
        base.state.tick_id = starforge_core::TickId(73);
        base.config.balance.skirmish.as_mut().unwrap().sensor_radius = 1;
        let mut trips = vec![];
        for owner in [None, Some(PLAYER), Some(ENEMY)] {
            let mut snapshot = base.clone();
            let moon = &mut snapshot.state.locations[2];
            moon.controller = owner;
            if owner.is_none() {
                moon.territory = TerritoryState::Neutral;
                moon.infrastructure.clear();
            }
            let mut g = GameSession::from_snapshot(snapshot);
            let order = if owner.is_none() {
                Command::Claim { target: 3 }
            } else {
                fleet(1, 3, 4, 3)
            };
            let preview = g.preview(PLAYER, order.clone()).unwrap();
            assert!(preview.enabled, "{:?}", preview.reason);
            issue(&mut g, PLAYER, order);
            let t = &g.state().transits[0];
            assert_eq!(t.origin_id, 1);
            assert_eq!(t.depart_tick, g.current_tick());
            assert_eq!(t.eta_tick.0, 73 + u64::from(preview.ticks.unwrap()));
            trips.push(preview.ticks.unwrap());
            if owner == Some(ENEMY) {
                assert!(
                    g.frame(ENEMY, 0)
                        .unwrap()
                        .events
                        .iter()
                        .any(|e| e.kind == "rival_incoming" && e.tick == 73)
                );
            }
        }
        assert_eq!(trips, [15, 15, 15]);
    }
}
