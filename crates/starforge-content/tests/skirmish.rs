use starforge_content::{
    CompiledScenario, compile_scenario_bundle, parse_ruleset_document, parse_scenario_document,
};
use starforge_core::{
    BuildCapacity, CommandKind, EnergyPotential, GameSession, InfrastructureKind as Family,
    InfrastructureSeed, LocationKind as Kind, MatchSeed, PlayerId, RelayStatus, ResourceRichness,
    ResourceStockpiles, SessionId, TerritoryState, VictoryState, bot,
    config::SingularSite,
    frame::{Body, Command, Frame, Infra, Resources},
    orbit::{distance, position},
};

const HUMAN: PlayerId = PlayerId(1);
const RULES: &str = include_str!("../../../content/ruleset.skirmish.yaml");
const SCENARIO: &str = include_str!("../../../scenarios/skirmish.yaml");

fn compiled(seed: u64, bots: &[PlayerId]) -> CompiledScenario {
    let mut rules = parse_ruleset_document(RULES).unwrap();
    rules.balance.skirmish.as_mut().unwrap().bot_players = bots.to_vec();
    let mut scenario = parse_scenario_document(SCENARIO).unwrap();
    scenario.seed = MatchSeed(seed);
    compile_scenario_bundle(&rules, &scenario).unwrap()
}
fn session(bundle: CompiledScenario) -> GameSession {
    GameSession::new(SessionId(1), bundle.game_config, bundle.scenario_config)
}
fn frame(game: &GameSession) -> Frame {
    game.frame(HUMAN, game.event_log().len()).unwrap()
}
fn family(body: &Body, name: &str) -> Option<Infra> {
    body.infrastructure
        .as_ref()?
        .iter()
        .find(|i| i.kind == name)
        .cloned()
}

#[test]
fn neighbourhoods_are_safe_equal_and_short_of_both_scarce_roles() {
    for seed in 0..256 {
        let bundle = compiled(seed, &[]);
        let bodies = &bundle.scenario_config.starting_locations;
        assert!((16..=20).contains(&bodies.len()));
        let pos =
            |id| position(id, 0, bodies.len(), |id| bodies.get(id as usize - 1)?.orbit).unwrap();
        let homes: Vec<_> = bodies.iter().filter(|b| b.homeworld_of.is_some()).collect();
        assert_eq!(homes.len(), 2);
        assert!(distance(pos(homes[0].location_id), pos(homes[1].location_id)) >= 1515);

        let mut accessible_value = Vec::new();
        for home in homes {
            let origin = pos(home.location_id);
            assert_eq!(home.kind, Kind::HabitablePlanet);
            assert_eq!(home.orbit.unwrap().radius, 760);
            let mut near: Vec<_> = bodies
                .iter()
                .filter(|b| b.location_id != home.location_id)
                .collect();
            near.sort_by_key(|b| distance(origin, pos(b.location_id)));
            let safe = &near[..2];
            for b in safe {
                assert!(distance(origin, pos(b.location_id)) <= 105);
                assert!(
                    b.hostile_remnant.is_none() && !b.has_environmental_hazard && b.site.is_none()
                );
            }
            assert!(safe.iter().any(|b| b.kind == Kind::Moon
                && b.energy_potential == EnergyPotential::High
                && b.orbit.unwrap().parent == Some(home.location_id)));
            assert!(
                safe.iter().any(|b| b.kind == Kind::BarrenWorld
                    && b.resource_richness == ResourceRichness::Rich)
            );
            for scarce in [Kind::GasGiant, Kind::AsteroidCluster] {
                let source = near.iter().find(|b| b.kind == scarce).unwrap();
                assert!(
                    source.orbit.unwrap().radius < 500
                        && distance(origin, pos(source.location_id)) > 250
                );
            }

            // Weight each world's output bonuses by inverse launch time, including
            // every middle world (not just the two identical starting neighbours).
            let value: u64 = bodies
                .iter()
                .filter(|b| b.orbit.unwrap().parent.is_none() && b.orbit.unwrap().radius < 500)
                .map(|b| {
                    let role = &bundle.game_config.balance.world_roles[&b.kind];
                    let rare = role.rare_percent
                        * if b.site == Some(SingularSite::DeepVein) {
                            3
                        } else {
                            1
                        };
                    let value = role.common_percent
                        + rare
                        + role.volatiles_percent
                        + role.energy_percent
                        + role.capacity_percent;
                    u64::from(value) * 100
                        / u64::from(14 + distance(origin, pos(b.location_id)) / 15)
                })
                .sum();
            accessible_value.push(value);
        }
        assert!(
            accessible_value.iter().max().unwrap() * 100
                <= accessible_value.iter().min().unwrap() * 140,
            "seed {seed}: {accessible_value:?}"
        );
        let sites: Vec<_> = bodies.iter().filter(|b| b.site.is_some()).collect();
        assert_eq!(sites.len(), 3);
        assert!(
            sites
                .iter()
                .all(|b| b.orbit.unwrap().radius < 500 || b.hostile_remnant.is_some())
        );
        let vein = sites
            .iter()
            .find(|b| b.site == Some(SingularSite::DeepVein))
            .unwrap();
        assert_eq!(vein.kind, Kind::AsteroidCluster);
        let array = sites
            .iter()
            .find(|b| b.site == Some(SingularSite::DormantArray))
            .unwrap();
        assert!(array.hostile_remnant.is_some());
        assert!(
            array
                .starting_infrastructure
                .iter()
                .any(|i| i.kind == Family::Datacenter && i.tier == 3)
        );
        assert!(
            bodies
                .iter()
                .filter(|b| b.kind == Kind::VolcanicWorld)
                .all(|b| b.has_environmental_hazard)
        );
    }
}

#[test]
fn safe_district_even_fully_built_cannot_train_tier_three() {
    let mut bundle = compiled(42, &[]);
    let balance = &bundle.game_config.balance;
    let goal = &balance.training_tiers[&3];
    for b in &mut bundle.scenario_config.starting_locations {
        if ![1, 3, 4].contains(&b.location_id) {
            continue;
        }
        b.controller = Some(HUMAN);
        b.territory = TerritoryState::Owned;
        b.relay_status = RelayStatus::Connected;
        b.starting_infrastructure = [
            Family::CommandNexus,
            Family::RelayUplink,
            Family::EnergyProducer,
            Family::Datacenter,
        ]
        .into_iter()
        .map(|kind| InfrastructureSeed {
            tier: balance.level_cap(&b.kind, &kind),
            kind,
            starts_online: true,
            starts_damaged: false,
        })
        .collect();
    }
    assert!(goal.minimum_worlds > 3);
    let needed = goal.required_throughput;
    let f = frame(&session(bundle));
    assert_eq!(f.compute.capacity, 300);
    assert!(f.compute.free < needed);
}

#[test]
fn roles_and_material_costs_agree_in_projection_and_execution() {
    let mut bundle = compiled(42, &[]);
    bundle.game_config.balance.home_stockpiles = Some(ResourceStockpiles {
        common_materials: 10000,
        volatiles: 10000,
        rare_materials: 10000,
    });
    // Compare like for like: same traits, same mine level, one operating relay.
    for b in &mut bundle.scenario_config.starting_locations {
        b.controller = Some(HUMAN);
        b.territory = TerritoryState::Owned;
        b.relay_status = RelayStatus::Connected;
        b.energy_potential = EnergyPotential::Moderate;
        b.resource_richness = ResourceRichness::Moderate;
        b.build_capacity = BuildCapacity::Standard;
        b.starting_infrastructure = [
            Family::RelayUplink,
            Family::MiningSite,
            Family::EnergyProducer,
            Family::Datacenter,
        ]
        .into_iter()
        .filter(|kind| bundle.game_config.balance.level_cap(&b.kind, kind) > 0)
        .map(|kind| InfrastructureSeed {
            kind,
            tier: 1,
            starts_online: true,
            starts_damaged: false,
        })
        .collect();
    }
    let mut game = session(bundle);
    let f = frame(&game);
    let body = |kind: &str| f.bodies.iter().find(|b| b.kind == kind).unwrap();
    let home = body("habitable_planet");
    for kind in ["energy_producer", "datacenter", "mining_site"] {
        assert_eq!(family(home, kind).unwrap().max_level, 5);
    }
    assert_eq!(
        family(body("moon"), "energy_producer").unwrap().max_level,
        2
    );
    let gas = body("gas_giant");
    let forbidden = family(gas, "datacenter").unwrap();
    assert_eq!((forbidden.level, forbidden.max_level), (0, 0));
    assert!(forbidden.upgrade.is_none());
    let err = game
        .issue_frame_command(
            HUMAN,
            Command::Upgrade {
                body: gas.id,
                infra: Family::Datacenter,
            },
        )
        .unwrap_err();
    assert_eq!(err.code, "unavailable_family");
    let effect = family(gas, "mining_site").unwrap().effect.unwrap();
    assert_eq!(
        (effect.stat.as_str(), effect.current, effect.next),
        ("volatiles", 12, 24)
    );
    let ice = body("ice_world");
    assert_eq!(family(ice, "datacenter").unwrap().effect.unwrap().next, 128);
    assert_eq!(ice.output.as_ref().unwrap().energy, 20);
    assert_eq!(
        f.bodies
            .iter()
            .find(|b| b.kind == "volcanic_world" && b.site.is_none())
            .unwrap()
            .output
            .as_ref()
            .unwrap()
            .energy,
        72
    );
    let barren = body("barren_world");
    assert_eq!(barren.output.as_ref().unwrap().income.common, 16);
    let dc = family(barren, "datacenter").unwrap();
    assert!(dc.upgrade.is_none());
    let effect = dc.effect.unwrap();
    assert_eq!(effect.current, effect.next);
    assert_eq!(
        game.issue_frame_command(
            HUMAN,
            Command::Upgrade {
                body: barren.id,
                infra: Family::Datacenter
            }
        )
        .unwrap_err()
        .code,
        "max_infrastructure_level"
    );

    let mut belts: Vec<_> = f
        .bodies
        .iter()
        .filter(|b| b.kind == "asteroid_cluster")
        .map(|b| b.output.as_ref().unwrap().income.rare)
        .collect();
    belts.sort();
    assert_eq!(belts, [6, 18]);

    for (kind, name) in [
        (Family::EnergyProducer, "energy_producer"),
        (Family::Datacenter, "datacenter"),
    ] {
        let before = frame(&game);
        let cost = family(home, name).unwrap().upgrade.unwrap().cost;
        assert!(cost.common > 0);
        if kind == Family::Datacenter {
            assert!(cost.rare > 5 * cost.volatiles);
        } else {
            assert!(cost.volatiles > 5 * cost.rare);
        }
        game.issue_frame_command(
            HUMAN,
            Command::Upgrade {
                body: home.id,
                infra: kind,
            },
        )
        .unwrap();
        let after = frame(&game);
        assert_eq!(
            Resources {
                common: before.stockpiles.common - after.stockpiles.common,
                volatiles: before.stockpiles.volatiles - after.stockpiles.volatiles,
                rare: before.stockpiles.rare - after.stockpiles.rare
            },
            cost
        );
    }
}

#[test]
fn offline_repairs_use_the_family_materials_shown_in_the_frame() {
    let mut bundle = compiled(42, &[]);
    for family in &mut bundle.scenario_config.starting_locations[0].starting_infrastructure {
        if matches!(family.kind, Family::EnergyProducer | Family::Datacenter) {
            family.starts_online = false;
        }
    }
    let mut game = session(bundle);
    for (family_kind, name, expected) in [
        (
            Family::EnergyProducer,
            "energy_producer",
            Resources {
                common: 90,
                volatiles: 62,
                rare: 2,
            },
        ),
        (
            Family::Datacenter,
            "datacenter",
            Resources {
                common: 80,
                volatiles: 5,
                rare: 42,
            },
        ),
    ] {
        let before = frame(&game);
        let repair = family(&before.bodies[0], name).unwrap().repair.unwrap();
        assert!(repair.enabled);
        assert_eq!(repair.cost, expected);
        game.issue_frame_command(
            HUMAN,
            Command::Repair {
                body: 1,
                infra: family_kind,
            },
        )
        .unwrap();
        let after = frame(&game);
        assert_eq!(
            before.stockpiles.common - after.stockpiles.common,
            expected.common
        );
        assert_eq!(
            before.stockpiles.volatiles - after.stockpiles.volatiles,
            expected.volatiles
        );
        assert_eq!(
            before.stockpiles.rare - after.stockpiles.rare,
            expected.rare
        );
    }
}

#[test]
fn survey_pacify_claim_preserves_dormant_array_and_moon_discount_is_charged() {
    let mut game = session(compiled(7, &[]));
    let array = game
        .scenario()
        .starting_locations
        .iter()
        .find(|l| l.site == Some(SingularSite::DormantArray))
        .unwrap()
        .location_id;
    let body =
        |game: &GameSession, id| frame(game).bodies.into_iter().find(|b| b.id == id).unwrap();
    assert!(!body(&game, array).name.contains("Dormant array"));
    for target in [3, array] {
        game.issue_frame_command(HUMAN, Command::Survey { target })
            .unwrap();
    }
    game.advance_ticks(100);
    let claim = body(&game, 3).claim.unwrap();
    assert_eq!(
        claim.cost,
        Resources {
            common: 140,
            volatiles: 35,
            rare: 10
        }
    );
    let before = frame(&game).stockpiles;
    game.issue_frame_command(HUMAN, Command::Claim { target: 3 })
        .unwrap();
    let after = frame(&game).stockpiles;
    assert_eq!(before.common - after.common, claim.cost.common);
    assert_eq!(before.volatiles - after.volatiles, claim.cost.volatiles);
    assert_eq!(before.rare - after.rare, claim.cost.rare);
    assert!(body(&game, array).name.contains("Dormant array"));
    assert!(!body(&game, array).claim.unwrap().enabled);
    let pacify = body(&game, array).pacify.unwrap();
    let before = frame(&game).stockpiles;
    game.issue_command_now(
        HUMAN,
        CommandKind::DispatchPacificationTransit {
            origin_location_id: 1,
            destination_location_id: array,
        },
    )
    .unwrap();
    let flight = frame(&game);
    assert_eq!(before.common - flight.stockpiles.common, pacify.cost.common);
    assert_eq!(
        before.volatiles - flight.stockpiles.volatiles,
        pacify.cost.volatiles
    );
    assert_eq!(before.rare - flight.stockpiles.rare, pacify.cost.rare);
    assert!(flight.transits.iter().any(|t| t.kind == "pacify"
        && t.origin == pacify.origin
        && t.arrive_tick - flight.tick == u64::from(pacify.ticks)));
    game.advance_ticks(100);
    assert!(body(&game, array).claim.unwrap().enabled);
    game.issue_frame_command(HUMAN, Command::Claim { target: array })
        .unwrap();
    game.advance_ticks(100);
    assert_eq!(family(&body(&game, array), "datacenter").unwrap().level, 3);
    assert!(body(&game, array).output.unwrap().capacity > 0);
}

#[test]
fn bot_matches_finish_using_only_valid_orders() {
    for seed in 0..32 {
        let bundle = compiled(seed, &[]);
        let delay = bundle
            .game_config
            .balance
            .skirmish
            .as_ref()
            .unwrap()
            .reaction_ticks;
        let mut game = session(bundle);
        let f = frame(&game);
        assert_eq!(
            (f.compute.energy, f.compute.capacity, f.compute.upkeep),
            (40, 40, 10)
        );
        for tick in 1_u64..=3600 {
            game.advance_tick();
            if game.state().victory != VictoryState::Ongoing {
                break;
            }
            if tick.is_multiple_of(u64::from(delay.get())) {
                for player in [HUMAN, PlayerId(2)] {
                    let view = game.frame(player, usize::MAX).unwrap();
                    if let Some(command) = bot::decide(&view, delay) {
                        game.issue_frame_command(player, command)
                            .unwrap_or_else(|error| {
                                panic!("Seed {seed}, tick {tick}, player {}: {error}", player.0)
                            });
                    }
                }
            }
        }
        let VictoryState::Won { winner } = game.state().victory else {
            panic!("Seed {seed} timed out")
        };
        assert_eq!(game.frame(winner, usize::MAX).unwrap().model.tier, 3);
        let stopped = game.current_tick();
        game.advance_ticks(10);
        assert_eq!(stopped, game.current_tick());
        assert_eq!(
            game.issue_frame_command(HUMAN, Command::StartTraining)
                .unwrap_err()
                .code,
            "game_already_over"
        );
    }
}

#[test]
fn bot_play_repeats_across_fresh_sessions_replay_and_save_load() {
    let bundle = compiled(42, &[HUMAN, PlayerId(2)]);
    let mut first = session(bundle.clone());
    let mut second = session(bundle);
    first.advance_ticks(370);
    let restored = GameSession::from_snapshot_json(&first.snapshot_json().unwrap()).unwrap();
    let replayed = GameSession::replay_from_log(
        first.session_id(),
        first.config().clone(),
        first.scenario().clone(),
        first.replay_log().clone(),
    )
    .unwrap();
    let mut games = [restored, replayed];
    first.advance_ticks(3600);
    second.advance_ticks(3600);
    assert!(matches!(first.state().victory, VictoryState::Won { .. }));
    assert_eq!(first.state_hash(), second.state_hash());
    for g in &mut games {
        g.advance_ticks(3600);
        assert_eq!(first.state_hash(), g.state_hash());
        assert_eq!(first.replay_log(), g.replay_log());
    }
}

#[test]
fn easy_bot_waits_and_prioritizes_offline_repairs() {
    let game = session(compiled(42, &[]));
    let mut f = frame(&game);
    let delay = game
        .config()
        .balance
        .skirmish
        .as_ref()
        .unwrap()
        .reaction_ticks;
    let home = f.bodies.iter_mut().find(|b| b.is_home).unwrap();
    let dc = home
        .infrastructure
        .as_mut()
        .unwrap()
        .iter_mut()
        .find(|i| i.kind == "datacenter")
        .unwrap();
    dc.condition = Some("offline".into());
    let mut repair = dc.upgrade.clone().unwrap();
    repair.enabled = true;
    repair.reason = None;
    dc.repair = Some(repair);
    f.training_option.as_mut().unwrap().enabled = true;
    f.tick = 1;
    assert_eq!(bot::decide(&f, delay), None);
    f.tick = u64::from(delay.get());
    assert_eq!(
        bot::decide(&f, delay),
        Some(Command::Repair {
            body: 1,
            infra: Family::Datacenter
        })
    );
}

#[test]
fn fog_hides_rival_economy_unseen_colonies_and_historical_claims() {
    use starforge_core::frame::Owner;
    let enemy = PlayerId(2);
    let mut game = session(compiled(42, &[]));
    let f = frame(&game);
    assert!(f.opening.is_none());
    let rival = f.rival.unwrap();
    assert_eq!((rival.model.tier, rival.worlds, rival.home), (1, 1, None));
    let home = &f.bodies[1];
    assert_eq!(
        (&home.intel, home.owner, home.in_sensor_range),
        (&"obscured".to_owned(), None, false)
    );
    assert!(home.relay.is_none() && home.sensor_radius.is_none() && home.site.is_none());
    assert!(
        f.bodies
            .iter()
            .all(|b| b.raid.is_none() && b.assault.is_none() && b.garrison.is_none())
    );

    // Changing every private economic value on the rival home leaves the entire viewer frame identical.
    let mut altered = game.snapshot();
    let hidden = &mut altered.state.locations[1];
    hidden.stockpiles.common_materials = 123456;
    hidden.infrastructure[0].tier = 3;
    assert_eq!(frame(&game), frame(&GameSession::from_snapshot(altered)));

    let mut untouched = game.clone();
    let before_private_order = frame(&game);
    game.issue_frame_command(enemy, Command::Survey { target: 5 })
        .unwrap();
    assert_eq!(frame(&game), before_private_order);
    let mut hidden_flight = game.clone();
    for comparison in [&mut untouched, &mut hidden_flight] {
        comparison
            .issue_frame_command(HUMAN, Command::Survey { target: 3 })
            .unwrap();
    }
    assert_eq!(
        untouched.frame(HUMAN, 0).unwrap(),
        hidden_flight.frame(HUMAN, 0).unwrap()
    );
    game.advance_ticks(20);
    game.issue_frame_command(enemy, Command::Claim { target: 5 })
        .unwrap();
    game.advance_ticks(30);
    let f = game.frame(HUMAN, 0).unwrap();
    assert_eq!(f.rival.unwrap().worlds, 2);
    assert!(f.bodies[4].owner.is_none());
    assert!(f.events.is_empty());
    for target in [2, 5, 6] {
        game.issue_frame_command(HUMAN, Command::Survey { target })
            .unwrap();
    }
    game.advance_ticks(100);
    let f = game.frame(HUMAN, 0).unwrap();
    for index in [1, 4] {
        let b = &f.bodies[index];
        assert_eq!(b.owner, Some(Owner::Rival));
        assert_eq!(b.intel, "surveyed");
        assert!(b.traits.is_some() && b.relay.is_some());
        assert!(
            b.output.is_none()
                && b.connected.is_none()
                && b.infrastructure.is_none()
                && b.sensor_radius.is_none()
                && b.claim.is_none()
        );
    }
    assert_eq!(f.rival.unwrap().home, Some(2));
    assert!(!f.events.iter().any(|e| e.kind == "rival_claimed"));
    game.issue_frame_command(enemy, Command::Survey { target: 6 })
        .unwrap();
    game.advance_ticks(30);
    game.issue_frame_command(enemy, Command::Claim { target: 6 })
        .unwrap();
    game.advance_ticks(30);
    let f = game.frame(HUMAN, f.next_event_index).unwrap();
    assert!(
        f.events.iter().any(|e| e.kind == "rival_claimed"
            && e.body == Some(6)
            && e.actor == Some(Owner::Rival))
    );
}

#[test]
fn sensors_track_craft_and_worlds_but_only_a_home_contact_unlocks_run_progress() {
    use starforge_core::frame::Owner;
    let enemy = PlayerId(2);
    let mut bundle = compiled(3, &[]);
    let config = &mut bundle.game_config.balance;
    let run = config.training_tiers.get_mut(&2).unwrap();
    run.required_throughput = 25;
    run.minimum_worlds = 1;
    let mut game = session(bundle);
    game.issue_frame_command(enemy, Command::StartTraining)
        .unwrap();
    game.issue_frame_command(enemy, Command::Survey { target: 1 })
        .unwrap();
    let f = game.frame(HUMAN, 0).unwrap();
    assert!(f.transits.is_empty());
    let run = f.rival.unwrap().training.unwrap();
    assert_eq!(
        (
            run.target_tier,
            run.progress_ticks,
            run.required_ticks,
            run.stalled
        ),
        (2, None, None, None)
    );
    assert!(
        f.events
            .iter()
            .any(|e| e.kind == "rival_training_started" && e.actor == Some(Owner::Rival))
    );
    let mut spotted = false;
    for _ in 0..100 {
        game.advance_tick();
        let f = frame(&game);
        if let Some(t) = f.transits.first() {
            spotted = true;
            assert_eq!(t.owner, Owner::Rival);
        }
        assert!(f.rival.unwrap().home.is_none());
    }
    assert!(spotted && frame(&game).transits.is_empty());
    let f = game.frame(HUMAN, 0).unwrap();
    assert_eq!(
        f.events
            .iter()
            .filter(|e| e.kind == "rival_sighted" && e.body.is_none())
            .count(),
        1
    );
    // Move the home onto a short orbit that passes in and out of sensor range.
    let mut bundle = compiled(3, &[]);
    let homes = &mut bundle.scenario_config.starting_locations;
    let friendly = homes[0].orbit.unwrap();
    homes[1].orbit = Some(starforge_core::orbit::Orbit {
        period_ticks: 100,
        ..friendly
    });
    let config = &mut bundle.game_config.balance;
    let req = config.training_tiers.get_mut(&2).unwrap();
    req.required_throughput = 25;
    req.minimum_worlds = 1;
    let mut game = session(bundle);
    game.issue_frame_command(enemy, Command::StartTraining)
        .unwrap();
    let f = frame(&game);
    let b = &f.bodies[1];
    assert_eq!(b.owner, Some(Owner::Rival));
    assert!(
        b.in_sensor_range
            && b.traits.is_none()
            && b.relay.is_none()
            && b.output.is_none()
            && b.infrastructure.is_none()
    );
    assert_eq!(f.rival.unwrap().training.unwrap().progress_ticks, Some(0));
    game.advance_ticks(50);
    let f = frame(&game);
    assert!(!f.bodies[1].in_sensor_range && f.bodies[1].owner.is_none());
    assert_eq!(f.rival.unwrap().home, Some(2));
    game.issue_command_now(
        enemy,
        CommandKind::SetRelayStatus {
            location_id: 2,
            relay_status: RelayStatus::Disconnected,
        },
    )
    .unwrap();
    let f = game.frame(HUMAN, 0).unwrap();
    assert_eq!(f.rival.unwrap().training.unwrap().stalled, Some(true));
    assert!(
        f.events
            .iter()
            .any(|e| e.kind == "rival_training_stalled" && e.actor == Some(Owner::Rival))
    );
}

#[test]
fn windows_predict_the_actual_fastest_launch_and_furnace_scales_real_output() {
    let mut bundle = compiled(42, &[]);
    let furnace = bundle
        .scenario_config
        .starting_locations
        .iter_mut()
        .find(|l| l.site == Some(SingularSite::TidalFurnace))
        .unwrap();
    furnace.controller = Some(HUMAN);
    furnace.territory = TerritoryState::Owned;
    furnace.relay_status = RelayStatus::Connected;
    furnace.energy_potential = EnergyPotential::Moderate;
    furnace.orbit = Some(starforge_core::orbit::Orbit {
        radius: 400,
        phase_mdeg: 0,
        period_ticks: 120,
        parent: None,
    });
    for kind in [Family::EnergyProducer, Family::RelayUplink] {
        furnace.starting_infrastructure.push(InfrastructureSeed {
            kind,
            tier: 1,
            starts_online: true,
            starts_damaged: false,
        });
    }
    let index = (furnace.location_id - 1) as usize;
    let mut game = session(bundle);
    let f = frame(&game);
    assert!(f.bodies[2].survey.as_ref().unwrap().window.is_none());
    let (body, option) = f
        .bodies
        .iter()
        .find_map(|b| {
            let o = b.survey.as_ref()?;
            o.window.as_ref().map(|_| (b.id, o))
        })
        .unwrap();
    let w = option.window.as_ref().unwrap();
    assert!(
        w.best_ticks + 5 <= option.ticks
            && w.best_ticks * 5 <= option.ticks * 4
            && w.wait_ticks <= 180
    );
    let mut future = game.clone();
    future.advance_ticks(w.wait_ticks);
    let option = frame(&future).bodies[(body - 1) as usize]
        .survey
        .clone()
        .unwrap();
    assert_eq!(option.ticks, w.best_ticks);
    future
        .issue_frame_command(HUMAN, Command::Survey { target: body })
        .unwrap();
    assert_eq!(
        frame(&future).transits[0].arrive_tick,
        u64::from(w.wait_ticks + w.best_ticks)
    );
    for pct in [50, 100, 150, 100, 50] {
        let f = frame(&game);
        let b = &f.bodies[index];
        assert_eq!(b.site.as_ref().unwrap().output_pct, Some(pct));
        assert_eq!(b.output.as_ref().unwrap().energy, 72 * pct / 100);
        assert_eq!(f.compute.energy, 40 + 72 * pct / 100);
        assert_eq!(
            family(b, "energy_producer").unwrap().effect.unwrap().next,
            144 * pct / 100
        );
        game.advance_ticks(30);
    }
}

#[test]
fn standard_matches_are_deterministic_and_terminal_from_both_seats() {
    use starforge_core::{EventKind, config::Personality, frame::Owner};
    for seed in 0..5 {
        let mut bundle = compiled(seed, &[HUMAN, PlayerId(2)]);
        bundle
            .game_config
            .balance
            .skirmish
            .as_mut()
            .unwrap()
            .personalities
            .insert(HUMAN, Personality::Standard);
        let mut second = session(bundle.clone());
        let config = bundle.game_config.balance.skirmish.as_mut().unwrap();
        let seats = [HUMAN, PlayerId(2)].map(|id| (id, config.tuning(id)));
        config.bot_players.clear();
        let mut first = session(bundle);
        while first.current_tick().0 < 3600 && first.state().victory == VictoryState::Ongoing {
            first.advance_tick();
            for (id, tuning) in seats {
                if !first
                    .current_tick()
                    .0
                    .is_multiple_of(u64::from(tuning.reaction_ticks.get()))
                {
                    continue;
                }
                let view = first.frame(id, usize::MAX).unwrap();
                if let Some(command) = bot::decide_with(&view, tuning) {
                    first.issue_frame_command(id, command).unwrap();
                }
            }
        }
        second.advance_ticks(3600);
        assert_eq!(first.replay_log(), second.replay_log());
        assert_eq!(first.state_hash(), second.state_hash());
        assert!(
            !first
                .event_log()
                .iter()
                .any(|e| matches!(e.kind, EventKind::CommandRejected { .. }))
        );
        let VictoryState::Won { winner } = first.state().victory else {
            panic!("seed {seed} did not finish")
        };
        for viewer in [HUMAN, PlayerId(2)] {
            let f = first.frame(viewer, 0).unwrap();
            let outcome = f.r#match.outcome.unwrap();
            let (owner, kind) = if viewer == winner {
                (Owner::You, "match_won")
            } else {
                (Owner::Rival, "match_lost")
            };
            assert_eq!(
                (outcome.winner, outcome.tick, outcome.path.as_str()),
                (owner, f.tick, "model")
            );
            assert_eq!(
                f.events
                    .iter()
                    .filter(|e| e.kind == kind && e.actor == Some(owner))
                    .count(),
                1
            );
            assert!(
                f.bodies
                    .iter()
                    .flat_map(|b| [&b.survey, &b.claim, &b.pacify])
                    .flatten()
                    .all(|o| !o.enabled && o.reason.is_some())
            );
        }
        let hash = first.state_hash();
        first.advance_ticks(100);
        assert_eq!(hash, first.state_hash());
    }
}

#[test]
fn standard_uses_forecasts_reserves_and_array_value_from_its_frame() {
    use starforge_core::{config::BotTuning, frame::LaunchWindow};
    let game = session(compiled(42, &[]));
    let standard = game.config().balance.skirmish.as_ref().unwrap().standard;
    let easy = BotTuning::easy(standard.reaction_ticks);
    let mut f = frame(&game);
    f.tick = u64::from(standard.reaction_ticks.get());
    let moon = f.bodies[2].survey.as_ref().unwrap().clone();
    f.bodies[2].survey.as_mut().unwrap().window = Some(LaunchWindow {
        best_ticks: moon.ticks - 5,
        wait_ticks: 12,
    });
    assert_eq!(
        bot::decide_with(&f, easy),
        Some(Command::Survey { target: 3 })
    );
    assert_eq!(
        bot::decide_with(&f, standard),
        Some(Command::Survey { target: 4 })
    );

    for b in &mut f.bodies {
        b.survey = None;
    }
    f.bodies[2].traits = f.bodies[0].traits.clone();
    f.bodies[2].pacify = Some(moon.clone());
    f.bodies[2].site = Some(starforge_core::frame::Site {
        kind: "dormant_array".into(),
        output_pct: None,
    });
    f.bodies[3].traits = f.bodies[0].traits.clone();
    f.bodies[3].claim = Some(moon);
    f.training_option.as_mut().unwrap().required_throughput = 0;
    assert_eq!(
        bot::decide_with(&f, standard),
        Some(Command::Pacify { target: 3 })
    );
    f.bodies[2].pacify = None;
    f.bodies[3].claim = None;
    f.training_option.as_mut().unwrap().required_throughput = 60;
    let dc = f.bodies[0]
        .infrastructure
        .as_mut()
        .unwrap()
        .iter_mut()
        .find(|i| i.kind == "datacenter")
        .unwrap()
        .upgrade
        .as_mut()
        .unwrap();
    dc.enabled = false;
    f.stockpiles = dc.cost.clone();
    f.stockpiles.rare -= 1;
    f.income.rare = 1;
    let mine = f.bodies[0]
        .infrastructure
        .as_mut()
        .unwrap()
        .iter_mut()
        .find(|i| i.kind == "mining_site")
        .unwrap()
        .upgrade
        .as_mut()
        .unwrap();
    mine.enabled = true;
    mine.reason = None;
    assert_eq!(bot::decide_with(&f, standard), None);
    assert!(matches!(
        bot::decide_with(&f, easy),
        Some(Command::Upgrade {
            infra: Family::MiningSite,
            ..
        })
    ));
}

#[test]
fn surveyed_remnant_has_launch_forecasts_for_both_expeditions() {
    let mut bundle = compiled(42, &[]);
    let phase = bundle.scenario_config.starting_locations[0]
        .orbit
        .unwrap()
        .phase_mdeg;
    let array = bundle
        .scenario_config
        .starting_locations
        .iter_mut()
        .find(|b| b.site == Some(SingularSite::DormantArray))
        .unwrap();
    array.orbit = Some(starforge_core::orbit::Orbit {
        radius: 760,
        phase_mdeg: (phase + 90_000) % 360_000,
        period_ticks: 240,
        parent: None,
    });
    let id = array.location_id;
    let mut snapshot = session(bundle).snapshot();
    snapshot.state.players[0].visibility.mark_surveyed(id);
    let game = GameSession::from_snapshot(snapshot);
    let f = frame(&game);
    let target = f.bodies.iter().find(|b| b.id == id).unwrap();
    for (is_claim, option) in [
        (true, target.claim.as_ref().unwrap()),
        (false, target.pacify.as_ref().unwrap()),
    ] {
        let window = option.window.as_ref().unwrap();
        assert!(window.best_ticks + 5 <= option.ticks && 5 * window.best_ticks <= 4 * option.ticks);
        let mut later = game.clone();
        later.advance_ticks(window.wait_ticks);
        let target = frame(&later)
            .bodies
            .into_iter()
            .find(|b| b.id == id)
            .unwrap();
        let predicted = if is_claim {
            target.claim
        } else {
            target.pacify
        };
        assert_eq!(predicted.unwrap().ticks, window.best_ticks);
    }
}
