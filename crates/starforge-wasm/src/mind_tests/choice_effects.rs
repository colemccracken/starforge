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

fn researched(game: &GameSession, track: Track, ids: &[&str]) -> GameSession {
    let mut snap = game.snapshot();
    let rules = snap.config.balance.mind.as_ref().unwrap();
    let ids = ids.iter().map(|id| id.to_string()).collect::<Vec<_>>();
    assert!(
        snap.state.players[0]
            .research
            .set_completed(rules, track, &ids)
    );
    GameSession::from_snapshot(snap)
}

fn assert_payment(before: &Frame, after: &Frame, bill: &starforge_core::frame::Resources) {
    assert_eq!(
        before.stockpiles.common,
        after.stockpiles.common + bill.common
    );
    assert_eq!(
        before.stockpiles.volatiles,
        after.stockpiles.volatiles + bill.volatiles
    );
    assert_eq!(before.stockpiles.rare, after.stockpiles.rare + bill.rare);
}

#[test]
fn material_discounts_apply_to_both_runs_and_final_projects_reduce_ascension_load_and_time() {
    for original in [fixture(3), ascension_ready()] {
        let base = frame(&original).training_option.unwrap();
        let channel = base.target_tier == 5;
        let mut ids = vec!["batch_packing", "sample_reuse", "parallel_labs"];
        if channel {
            ids.extend(["tensor_streaming", "final_validation"]);
        }
        let mut game = researched(&original, Track::Training, &ids);
        let before = frame(&game);
        let quote = before.training_option.as_ref().unwrap();
        let preview = game.preview(PLAYER, Command::StartTraining).unwrap();
        assert!(preview.enabled);
        assert_eq!(preview.cost, quote.cost);
        assert_eq!(preview.ticks, Some(quote.required_ticks));
        assert_eq!(quote.cost.common, base.cost.common * 80 / 100);
        assert_eq!(quote.cost.volatiles, base.cost.volatiles * 80 / 100);
        assert_eq!(quote.cost.rare, base.cost.rare);
        assert_eq!(quote.required_ticks, if channel { 95 } else { 100 });
        assert_eq!(
            quote.required_throughput,
            base.required_throughput - if channel { 35 } else { 0 }
        );
        issue(&mut game, Command::StartTraining);
        let after = frame(&game);
        assert_payment(&before, &after, &quote.cost);
        assert_eq!(after.compute.training, quote.required_throughput);
        assert_eq!(after.training.unwrap().required_ticks, quote.required_ticks);
    }
}

#[test]
fn parallel_labs_only_accelerate_research_while_a_run_has_compute() {
    let progress = |game: &GameSession| frame(game).research.unwrap().projects[0].progress_ticks;
    for base in [fixture(3), ascension_ready()] {
        let mut game = researched(&base, Track::Training, &["batch_packing", "parallel_labs"]);
        issue(&mut game, choose(Track::Defense, "defense_2"));
        game.advance_ticks(8);
        assert_eq!(progress(&game), 8);
        issue(&mut game, Command::StartTraining);
        game.advance_ticks(8);
        assert_eq!(progress(&game), 18);
        if frame(&game).training.unwrap().site.is_some() {
            // One colony alone cannot fund the channel. A blocked channel
            // pauses lower-priority projects, regardless of the labs bonus.
            relay(&mut game, 4, RelayStatus::Disconnected);
            game.advance_ticks(8);
            assert_eq!(frame(&game).compute.training, 0);
            assert_eq!(progress(&game), 18);
            relay(&mut game, 4, RelayStatus::Connected);
            game.advance_ticks(8);
            assert_eq!(progress(&game), 28);
        }
        let funded_progress = progress(&game);
        issue(&mut game, Command::CancelTraining);
        game.advance_ticks(8);
        assert_eq!(frame(&game).compute.training, 0);
        assert_eq!(progress(&game), funded_progress + 8);
    }
}

#[test]
fn specialized_caches_reprice_only_the_matching_agent_on_completion() {
    let mut game = researched(&fixture(3), Track::Training, &["batch_packing"]);
    let agents = [Agent::EconomicOptimizer, Agent::ResearchDirector];
    for agent in agents {
        issue(&mut game, Command::DeployAgent { agent });
    }
    let prices = |game: &GameSession| {
        let f = frame(game);
        let amounts = agents.map(|agent| {
            f.agents
                .iter()
                .find(|a| a.kind == agent)
                .unwrap()
                .throughput
        });
        assert_eq!(f.compute.agents, amounts.iter().sum::<u32>());
        amounts
    };
    let [optimizer, director] = prices(&game);
    finish_project(&mut game, choose(Track::Training, "research_cache"));
    assert_eq!(prices(&game), [optimizer, director - 12]);
    finish_project(&mut game, choose(Track::Inference, "optimizer_cache"));
    assert_eq!(prices(&game), [optimizer - 8, director - 12]);
    for agent in agents {
        issue(&mut game, Command::RetireAgent { agent });
        issue(&mut game, Command::DeployAgent { agent });
    }
    assert_eq!(prices(&game), [optimizer - 8, director - 12]);
}

#[test]
fn orbital_level_and_world_specific_inference_gains_require_a_connected_site() {
    let mut snap = fixture(4).snapshot();
    let ice = &mut snap.state.locations[0];
    ice.kind = starforge_core::LocationKind::IceWorld;
    ice.infrastructure
        .extend([build(Kind::SolarArray, 2), build(Kind::ComputePlatform, 3)]);
    let volcano = &mut snap.state.locations[3];
    volcano.kind = starforge_core::LocationKind::VolcanicWorld;
    volcano
        .infrastructure
        .iter_mut()
        .find(|i| i.kind == Kind::Datacenter)
        .unwrap()
        .tier = 3;
    let mut base = GameSession::from_snapshot(snap);
    let mut game = researched(
        &base,
        Track::Inference,
        &[
            "solar_tracking",
            "tensor_relays",
            "cryogenic_cooling",
            "flagship_clusters",
            "geothermal_routing",
        ],
    );
    let gains = |game: &GameSession, base: &GameSession, index: usize| {
        let now = &game.state().locations[index].economy;
        let before = &base.state().locations[index].economy;
        (
            now.generated_energy - before.generated_energy,
            now.datacenter_capacity - before.datacenter_capacity,
        )
    };
    assert_eq!(gains(&game, &base, 0), (2 * 6, 3 * 6 + 25 + 20));
    assert_eq!(gains(&game, &base, 3), (20, 0));
    let total = frame(&game).compute;
    let original = frame(&base).compute;
    assert_eq!(total.energy - original.energy, 32);
    assert_eq!(total.capacity - original.capacity, 63);
    for (body, index) in [(1, 0), (4, 3)] {
        relay(&mut base, body, RelayStatus::Disconnected);
        relay(&mut game, body, RelayStatus::Disconnected);
        assert_eq!(gains(&game, &base, index), (0, 0));
    }
}

#[test]
fn radar_and_lattice_add_range_only_at_the_matching_connected_world() {
    let mut snap = fixture(3).snapshot();
    snap.state.locations[3]
        .infrastructure
        .push(build(Kind::DefenseLattice, 2));
    let base = GameSession::from_snapshot(snap);
    let radius = |game: &GameSession, i: usize| frame(game).bodies[i].sensor_radius.unwrap();
    let mut game = researched(&base, Track::Defense, &["home_watch", "lattice_sensors"]);
    assert_eq!(radius(&game, 0), radius(&base, 0) + 45);
    assert_eq!(radius(&game, 3), radius(&base, 3) + 50);
    relay(&mut game, 1, RelayStatus::Disconnected);
    relay(&mut game, 4, RelayStatus::Disconnected);
    for i in [0, 3] {
        assert_eq!(radius(&game, i), radius(&base, i));
    }
}

#[test]
fn hardened_bunkers_reduce_only_connected_military_works_wear() {
    let mut base = fixture(3);
    let mut game = researched(&base, Track::Defense, &["hardened_bunkers"]);
    for sim in [&mut base, &mut game] {
        relay(sim, 4, RelayStatus::Disconnected);
        sim.advance_ticks(100);
    }
    for i in [0, 3] {
        for (before, after) in base.state().locations[i]
            .infrastructure
            .iter()
            .zip(&game.state().locations[i].infrastructure)
        {
            assert!(before.wear > 0);
            if i == 0 && before.kind == Kind::MilitaryWorks {
                assert_eq!(after.wear * 4, before.wear * 3);
            } else {
                assert_eq!(after.wear, before.wear);
            }
        }
    }
}

#[test]
fn fault_isolation_extends_the_response_window_and_delays_the_default() {
    let mut snap = fixture(4).snapshot();
    let friction = snap.config.balance.friction.as_mut().unwrap();
    friction.incident_interval = std::num::NonZeroU32::MIN;
    let window = friction.incident_window.get();
    snap.state.locations[0].friction.damaged_until = 100;
    let mut base = GameSession::from_snapshot(snap);
    let mut game = researched(
        &base,
        Track::Defense,
        &["home_watch", "hot_standby", "incident_buffer"],
    );
    for _ in 0..100 {
        game.advance_tick();
        base.advance_tick();
        if game.state().locations[0].friction.incident.is_some() {
            break;
        }
    }
    assert_eq!(frame(&base).incidents[0].remaining_ticks, u64::from(window));
    assert_eq!(
        frame(&game).incidents[0].remaining_ticks,
        u64::from(window + 12)
    );
    base.advance_ticks(window);
    game.advance_ticks(window);
    assert!(frame(&base).incidents.is_empty());
    assert_eq!(frame(&game).incidents[0].remaining_ticks, 12);
    game.advance_ticks(12);
    assert!(frame(&game).incidents.is_empty());
}

#[test]
fn hot_standby_and_spare_parts_match_the_shutdown_preview_payment_and_recovery_tick() {
    let mut snap = fixture(4).snapshot();
    snap.state.last_incident = 1;
    snap.state.locations[0].friction.incident = Some(starforge_core::escalation::IncidentState {
        id: 1,
        family: Kind::Datacenter,
        cause: "Cooling failure".into(),
        opened: 0,
        deadline: 24,
        cascade: true,
    });
    let base = GameSession::from_snapshot(snap);
    let mut game = researched(
        &base,
        Track::Defense,
        &["home_watch", "hot_standby", "spare_parts"],
    );
    let before = frame(&game);
    let incident = &before.incidents[0];
    let quote = incident
        .responses
        .iter()
        .find(|r| r.id == "shutdown")
        .unwrap();
    let cmd = Command::RespondIncident {
        incident: incident.id,
        response: quote.id.clone(),
    };
    let preview = game.preview(PLAYER, cmd.clone()).unwrap();
    let full_cost = base.preview(PLAYER, cmd.clone()).unwrap().cost;
    assert_eq!(quote.cost.common, full_cost.common / 2);
    assert_eq!(quote.cost.volatiles, full_cost.volatiles / 2);
    assert_eq!(quote.cost.rare, full_cost.rare / 2);
    assert_eq!(quote.outage_ticks, 5);
    assert_eq!(preview.ticks, Some(quote.outage_ticks));
    assert_eq!(preview.cost, quote.cost);
    issue(&mut game, cmd);
    assert_payment(&before, &frame(&game), &quote.cost);
    game.advance_ticks(4);
    assert_eq!(
        game.state().locations[0].friction.outage,
        Some((Kind::Datacenter, 1))
    );
    game.advance_tick();
    assert!(game.state().locations[0].friction.outage.is_none());
    assert_eq!(frame(&game).compute.capacity, before.compute.capacity);
}
