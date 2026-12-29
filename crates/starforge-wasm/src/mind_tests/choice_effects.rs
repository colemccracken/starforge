use super::*;

fn alternatives(game: GameSession, track: Track, levels: &[u8]) -> GameSession {
    let mut snap = game.snapshot();
    let research = &mut snap.state.players[0].research;
    research.levels.insert(track, *levels.last().unwrap());
    research
        .alternatives
        .entry(track)
        .or_default()
        .extend(levels);
    GameSession::from_snapshot(snap)
}

#[test]
fn training_choices_change_the_bill_and_the_reservation_for_new_runs() {
    for original in [fixture(3), ascension_ready()] {
        let base = frame(&original).training_option.unwrap();
        assert!(base.cost.rare > 0);
        let mut game = alternatives(original, Track::Training, &[2, 3]);
        let before = frame(&game);
        let quote = before.training_option.unwrap();
        assert_eq!(quote.required_throughput, base.required_throughput - 50);
        assert_eq!(quote.required_ticks, base.required_ticks);
        assert_eq!(quote.cost.rare, 0);
        issue(&mut game, Command::StartTraining);
        let after = frame(&game);
        assert_eq!(after.stockpiles.rare, before.stockpiles.rare);
        assert_eq!(
            after.stockpiles.common + quote.cost.common,
            before.stockpiles.common
        );
        assert_eq!(after.compute.training, quote.required_throughput);
    }
}

#[test]
fn checkpoint_replication_moves_a_run_once_and_keeps_progress() {
    let mut snap = ascension_ready().snapshot();
    snap.state.locations[0]
        .infrastructure
        .push(build(Kind::AscensionComplex, 4));
    let mut game = alternatives(
        GameSession::from_snapshot(snap),
        Track::Training,
        &[2, 3, 4],
    );
    issue(&mut game, Command::StartTraining);
    game.advance_ticks(5);
    let before = frame(&game).training.unwrap();
    assert_eq!(before.site, Some(1));
    relay(&mut game, 1, RelayStatus::Disconnected);
    game.advance_ticks(1);
    let after = frame(&game).training.unwrap();
    assert_eq!(after.site, Some(4));
    assert!(after.progress_ticks >= before.progress_ticks);
    assert!(
        game.state().players[1]
            .visibility
            .announced_sites
            .contains(&4)
    );
    relay(&mut game, 1, RelayStatus::Connected);
    game.advance_ticks(1);
    assert_eq!(frame(&game).training.unwrap().site, Some(4));
}

#[test]
fn edge_inference_and_orbital_mesh_quote_actual_connected_output() {
    let mut snap = fixture(3).snapshot();
    snap.state.locations[0]
        .infrastructure
        .push(build(Kind::SolarArray, 2));
    let base = GameSession::from_snapshot(snap);
    let initial = frame(&base).compute;
    let mut game = alternatives(base, Track::Inference, &[2, 3]);
    let before = frame(&game);
    assert_eq!(before.compute.energy, initial.energy);
    assert_eq!(before.compute.capacity, initial.capacity + 60);
    let effect = before.bodies[0]
        .infrastructure
        .as_ref()
        .unwrap()
        .iter()
        .find(|i| i.kind == "compute_platform")
        .unwrap()
        .effect
        .as_ref()
        .unwrap();
    assert_eq!(effect.paired_gain, Some(60));
    issue(
        &mut game,
        Command::Upgrade {
            body: 1,
            infra: Kind::ComputePlatform,
        },
    );
    game.advance_ticks(40);
    let after = frame(&game);
    assert_eq!(after.compute.energy, initial.energy + 60);
    assert_eq!(
        after.compute.capacity,
        before.compute.capacity + effect.next - effect.current
    );
    relay(&mut game, 1, RelayStatus::Disconnected);
    assert_eq!(frame(&game).compute.capacity, initial.capacity / 2 + 30);
}

#[test]
fn sparse_experts_reprices_deployed_and_future_agents() {
    let mut game = alternatives(fixture(4), Track::Inference, &[2, 3]);
    issue(
        &mut game,
        Command::DeployAgent {
            agent: Agent::ScoutDirector,
        },
    );
    let before = frame(&game).compute.agents;
    issue(&mut game, choose(Track::Inference, "inference_4_alt"));
    let ticks = frame(&game).research.unwrap().projects[0].required_ticks;
    game.advance_ticks(ticks);
    let after = frame(&game);
    assert_eq!(after.compute.agents, before - 20);
    assert_eq!(
        after
            .agents
            .iter()
            .find(|a| a.kind == Agent::ScoutDirector)
            .unwrap()
            .throughput,
        before - 20
    );
    issue(
        &mut game,
        Command::DeployAgent {
            agent: Agent::EconomicOptimizer,
        },
    );
    assert_eq!(frame(&game).compute.agents, before - 20 + 15);
}

#[test]
fn patch_synthesis_waives_repairs_and_self_healing_needs_a_relay() {
    let mut snap = fixture(4).snapshot();
    let threshold = snap.config.balance.wear.degraded;
    for index in [0, 3] {
        let mine = &mut snap.state.locations[index].infrastructure[0];
        mine.wear = threshold;
        mine.condition = Condition::Degraded;
    }
    let mut game = alternatives(GameSession::from_snapshot(snap), Track::Defense, &[2]);
    let before = frame(&game);
    let repair = before.bodies[0]
        .infrastructure
        .as_ref()
        .unwrap()
        .iter()
        .find(|i| i.kind == "mining_site")
        .unwrap()
        .repair
        .as_ref()
        .unwrap();
    assert_eq!(
        repair.cost.common + repair.cost.rare + repair.cost.volatiles,
        0
    );
    issue(
        &mut game,
        Command::Repair {
            body: 1,
            infra: Kind::MiningSite,
        },
    );
    assert_eq!(frame(&game).stockpiles, before.stockpiles);
    let mut game = alternatives(game, Track::Defense, &[2, 3, 4]);
    relay(&mut game, 4, RelayStatus::Disconnected);
    game.advance_ticks(1);
    let mine = || &game.state().locations[3].infrastructure[0];
    assert!(mine().wear >= threshold);
    let worn = mine().wear;
    relay(&mut game, 4, RelayStatus::Connected);
    game.advance_ticks(1);
    assert_eq!(game.state().locations[3].infrastructure[0].wear, worn - 5);
}

#[test]
fn relay_failover_caps_outages_from_incoming_raids() {
    let mut snap = fixture(3).snapshot();
    snap.state.players[1].model_tier = 2;
    snap.state.locations[3]
        .infrastructure
        .retain(|i| i.kind != Kind::MilitaryWorks);
    let mut game = alternatives(GameSession::from_snapshot(snap), Track::Defense, &[3]);
    for command in [Command::Survey { target: 4 }, Command::Raid { target: 4 }] {
        game.issue_frame_command(PlayerId(2), command).unwrap();
        let eta = game.state().transits[0].eta_tick.0;
        game.advance_ticks((eta - game.current_tick().0) as u32);
    }
    assert_eq!(
        frame(&game).bodies[3].relay.as_ref().unwrap().restore_ticks,
        Some(8)
    );
}
