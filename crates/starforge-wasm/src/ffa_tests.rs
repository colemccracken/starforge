//! Competitive seat identities, private observations and the transitions that only arise in a crowd.
use super::*;
use starforge_core::{
    EventKind, RelayStatus, TerritoryState, TickId, TransitKind, TransitState, VictoryState,
    config::Personality::*,
    frame::Frame,
    orbit,
    session::exchange::Material::*,
    war::{Forces, Siege},
};
use std::collections::{BTreeMap, BTreeSet};

fn game(mode: MatchMode, n: usize) -> GameSession {
    new_game_with_rivals(42, mode, &vec![Easy; n - 1]).unwrap()
}

fn tactical() -> GameSession {
    tactical_with_seats(4)
}
fn tactical_with_seats(seats: usize) -> GameSession {
    let mut s = game(MatchMode::Full, seats).snapshot();
    let config = s.config.balance.skirmish.as_mut().unwrap();
    config.bot_players.clear();
    config.sensor_radius = 1;
    for p in &mut s.state.players {
        p.model_tier = 2;
    }
    GameSession::from_snapshot(s)
}
fn frame(g: &GameSession, id: u8) -> Frame {
    g.frame(PlayerId(id), 0).unwrap()
}
fn home(g: &GameSession, id: u8) -> u32 {
    g.state()
        .locations
        .iter()
        .find(|l| l.homeworld_of == Some(PlayerId(id)))
        .unwrap()
        .location_id
}
fn flight(g: &GameSession, player: u8, target: u8, ships: u32, troops: u32) -> TransitState {
    TransitState {
        transit_id: 71,
        player_id: PlayerId(player),
        origin_id: home(g, player),
        destination_id: home(g, target),
        depart_tick: TickId(0),
        eta_tick: TickId(1),
        kind: TransitKind::Fleet,
        forces: Some(Forces { ships, troops }),
        salvo: None,
        force: None,
        warned: vec![],
        contact_ids: Default::default(),
    }
}

#[test]
fn every_mode_and_seat_serializes_identities_and_exchange_keys() {
    use super::tests::keys;
    for mode in [MatchMode::Opening, MatchMode::Skirmish, MatchMode::Full] {
        for n in if mode == MatchMode::Opening {
            1..=1
        } else {
            1..=4
        } {
            let g = if mode == MatchMode::Opening {
                new_game(42, mode).unwrap()
            } else {
                game(mode, n)
            };
            for viewer in 1..=n {
                let f = serde_json::to_value(frame(&g, viewer as u8)).unwrap();
                assert_eq!(f["you"], viewer);
                assert_eq!(f["match"]["players"], n);
                keys(&f["match"], "players mode winning_tier outcome strikes");
                assert_eq!(f["match"]["strikes"], mode == MatchMode::Full && n > 1);
                let mut colour = 0;
                for (i, p) in f["players"].as_array().unwrap().iter().enumerate() {
                    keys(
                        p,
                        "id you name colour personality model worlds home training defeated defeated_tick",
                    );
                    keys(&p["model"], "tier name");
                    assert_eq!(p["id"], i + 1);
                    assert_eq!(
                        p["colour"],
                        if i + 1 == viewer {
                            0
                        } else {
                            colour += 1;
                            colour
                        }
                    );
                    assert_eq!(p["personality"].is_null(), i == 0);
                    assert_eq!(p["you"], i + 1 == viewer);
                }
                for b in f["bodies"].as_array().unwrap() {
                    keys(b, super::tests::BODY_KEYS);
                    assert_eq!(b["owner"].is_null(), b["owner_id"].is_null());
                    assert!(b["last_salvo"].is_null());
                    assert_eq!(b["crippled"], false);
                    if mode != MatchMode::Full || n == 1 {
                        for field in ["interception", "strike", "arsenal"] {
                            assert!(b[field].is_null(), "{mode:?} {n} {viewer} {field}");
                        }
                    }
                }
                for event in f["events"].as_array().unwrap() {
                    assert_eq!(event.get("strike"), Some(&serde_json::Value::Null));
                }
                if n == 1 {
                    assert!(f["rival"].is_null());
                } else {
                    assert_eq!(f["rival"]["id"], if viewer == 1 { 2 } else { 1 });
                }
                if mode == MatchMode::Opening {
                    assert!(f["exchange"].is_null());
                } else {
                    let offers = f["exchange"].as_array().unwrap();
                    assert_eq!(offers.len(), 6);
                    for o in offers {
                        keys(o, "give get rate max enabled reason");
                        assert_eq!(o["rate"], 5);
                        assert!(o["reason"].is_string());
                    }
                }
            }
        }
    }
    let mut sim = Simulator::default();
    for rivals in [
        json!(["easy", "easy", "easy", "easy"]),
        json!(["no_agents"]),
    ] {
        assert_eq!(
            sim.dispatch(
                &serde_json::to_vec(
                    &json!({"op":"new_game","seed":0,"mode":"full","rivals":rivals})
                )
                .unwrap()
            )["ok"],
            false
        );
    }
}

#[test]
fn competitive_nested_identity_keys_all_sizes() {
    use super::tests::keys;
    for mode in [MatchMode::Skirmish, MatchMode::Full] {
        for seats in 2..=4 {
            let g = game(mode, seats);
            let mut snap = g.snapshot();
            let last = seats as u8;
            let cap = home(&g, 1);
            let mut fleet = flight(&g, last, 1, 3, 4);
            fleet.eta_tick = TickId(50);
            snap.state.transits.push(fleet);
            snap.state
                .locations
                .iter_mut()
                .find(|l| l.location_id == cap)
                .unwrap()
                .military
                .siege = Some(Siege {
                landing_deferred: false,
                hold_ticks: None,
                attacker: PlayerId(last),
                forces: Forces {
                    ships: 2,
                    troops: 3,
                },
                capture_at: None,
            });
            let g = GameSession::from_snapshot(snap);
            let us = serde_json::to_value(frame(&g, 1)).unwrap();
            let theirs = serde_json::to_value(frame(&g, last)).unwrap();
            let c = us["bodies"]
                .as_array()
                .unwrap()
                .iter()
                .find(|b| b["id"] == cap)
                .unwrap();
            keys(
                &c["contest"],
                "options engagement attacker attacker_id stage forces remaining_ticks hold_ticks",
            );
            assert_eq!(c["contest"]["attacker_id"], last);
            assert_eq!(c["contest"]["attacker"], "rival");
            let transit = &theirs["transits"][0];
            keys(
                transit,
                "id owner_id owner kind forces strike origin destination depart_tick arrive_tick",
            );
            assert_eq!(transit["owner_id"], last);
            assert_eq!(transit["owner"], "you");
            let mut snap = g.snapshot();
            snap.state.victory = VictoryState::Won {
                winner: PlayerId(last),
            };
            let g = GameSession::from_snapshot(snap);
            let out = serde_json::to_value(frame(&g, 1).r#match.outcome).unwrap();
            keys(&out, "worlds winner_id winner path tick");
            assert!(
                frame(&g, 1)
                    .exchange
                    .unwrap()
                    .iter()
                    .all(|o| !o.enabled && o.reason.is_some())
            );
            assert_eq!(out["winner_id"], last);
            assert_eq!(out["winner"], "rival");
        }
    }
}

#[test]
fn last_survey_remembers_orbital_holder_until_observed_again() {
    let g = tactical();
    let b = home(&g, 2);
    let mut s = g.snapshot();
    s.state
        .locations
        .iter_mut()
        .find(|l| l.location_id == b)
        .unwrap()
        .military
        .siege = Some(Siege {
        landing_deferred: false,
        hold_ticks: None,
        attacker: PlayerId(3),
        forces: Forces {
            ships: 6,
            troops: 1,
        },
        capture_at: None,
    });
    let mut g = GameSession::from_snapshot(s);
    g.issue_frame_command(PLAYER, Command::Survey { target: b })
        .unwrap();
    g.advance_ticks(120);
    let defence = |g: &GameSession| {
        frame(g, 1)
            .bodies
            .into_iter()
            .find(|body| body.id == b)
            .unwrap()
            .raid
            .unwrap()
            .defence
            .unwrap()
    };
    let observed = defence(&g);
    assert!(observed > 0);
    let mut s = g.snapshot();
    s.state
        .locations
        .iter_mut()
        .find(|l| l.location_id == b)
        .unwrap()
        .military
        .siege = None;
    let mut g = GameSession::from_snapshot(s);
    assert_eq!(defence(&g), observed);
    g.issue_frame_command(PLAYER, Command::Survey { target: b })
        .unwrap();
    g.advance_ticks(120);
    assert!(defence(&g) < observed);
}

#[test]
fn district_distances_slots_and_sites_over_sixty_seeds() {
    for n in 2..=4 {
        let mut nearest = (u32::MAX, 0);
        let mut moon = (u32::MAX, 0);
        let mut barren = (u32::MAX, 0);
        let mut sites = (u32::MAX, 0);
        let mut sampled = BTreeSet::new();
        for seed in 0..60 {
            for mode in [MatchMode::Full, MatchMode::Skirmish] {
                let g = new_game_with_rivals(seed, mode, &vec![Easy; n - 1]).unwrap();
                let bodies = &g.scenario().starting_locations;
                let pos = |id| {
                    orbit::position(id, 0, bodies.len(), |n| {
                        bodies.iter().find(|b| b.location_id == n)?.orbit
                    })
                    .unwrap()
                };
                let dist = |a, b| orbit::distance(pos(a), pos(b));
                let report = g.scenario().parity.as_ref().unwrap();
                assert!(report.passed && report.matched_starts);
                let mut neighbours = vec![];
                let mut expansions = BTreeMap::new();
                let mut satellites = BTreeMap::new();
                assert_eq!(bodies.iter().filter(|b| b.site.is_some()).count(), 3);
                for start in bodies.iter().filter(|b| b.homeworld_of.is_some()) {
                    let id = start.location_id;
                    let moons = bodies
                        .iter()
                        .filter(|b| b.orbit.unwrap().parent == Some(id))
                        .collect::<Vec<_>>();
                    assert_eq!(moons.len(), usize::from(report.home_moons));
                    assert!((1..=2).contains(&moons.len()));
                    let seat = start.homeworld_of.unwrap();
                    for m in &moons {
                        assert_eq!(m.kind, starforge_core::LocationKind::Moon);
                        let distance = dist(id, m.location_id);
                        moon.0 = moon.0.min(distance);
                        moon.1 = moon.1.max(distance);
                        assert!(satellites.insert(m.location_id, seat).is_none());
                    }
                    // Select the nearest safe resource world by actual distance
                    // so two seats cannot count the same site as their own.
                    let b = bodies
                        .iter()
                        .filter(|b| {
                            b.kind == starforge_core::LocationKind::BarrenWorld
                                && b.resource_richness == starforge_core::ResourceRichness::Rich
                                && !b.has_environmental_hazard
                                && b.hostile_remnant.is_none()
                        })
                        .min_by_key(|b| dist(id, b.location_id))
                        .unwrap();
                    assert!(expansions.insert(b.location_id, seat).is_none());
                    let rival = bodies
                        .iter()
                        .filter(|b| b.homeworld_of.is_some() && b.location_id != id)
                        .min_by_key(|b| dist(id, b.location_id))
                        .unwrap();
                    for (range, v) in [
                        (&mut nearest, dist(id, rival.location_id)),
                        (&mut barren, dist(id, b.location_id)),
                    ] {
                        range.0 = range.0.min(v);
                        range.1 = range.1.max(v);
                    }
                    for site in bodies.iter().filter(|b| b.site.is_some()) {
                        let v = dist(id, site.location_id);
                        sites.0 = sites.0.min(v);
                        sites.1 = sites.1.max(v);
                    }
                    neighbours.push((
                        start.orbital_slots,
                        moons
                            .iter()
                            .map(|m| (m.orbital_slots, &m.build_capacity, &m.energy_potential))
                            .collect::<Vec<_>>(),
                        b.orbital_slots,
                        b.build_capacity.clone(),
                    ));
                }
                assert!(neighbours.windows(2).all(|w| w[0] == w[1]));
                if sampled.insert((mode == MatchMode::Full, report.home_moons)) {
                    check_actual_claims(&g, &satellites, "moon");
                    check_actual_claims(&g, &expansions, "rich_barren");
                }
                if n > 2 {
                    // Extra moons increase the budget, preserving the other planets.
                    let planets_per_seat = if mode == MatchMode::Full { 5 } else { 4 };
                    assert_eq!(satellites.len(), n * usize::from(report.home_moons));
                    assert_eq!(bodies.len() - satellites.len(), n * planets_per_seat + 3);
                }
            }
        }
        println!(
            "{n} seats: nearest home {nearest:?}, moon {moon:?}, barren {barren:?}, all singular sites {sites:?}"
        );
        assert_eq!(sampled.len(), 4, "one- and two-moon systems in both modes");
        assert!(nearest.0 > 500 && moon.1 - moon.0 <= 4);
        assert!(barren.1 < nearest.0);
    }
}

// Cross-check the preflight report against real, concurrent launches from
// every home. Clearing bot orders keeps the comparison independent of tactics.
fn check_actual_claims(g: &GameSession, expansions: &BTreeMap<u32, PlayerId>, metric: &str) {
    let report = g.scenario().parity.as_ref().unwrap();
    let check = report.checks.iter().find(|c| c.metric == metric).unwrap();
    let mut snap = g.snapshot();
    snap.config
        .balance
        .skirmish
        .as_mut()
        .unwrap()
        .bot_players
        .clear();
    let mut idle = GameSession::from_snapshot(snap);
    let seats = g.state().players.len();
    assert_eq!(check.seat_ticks.len(), seats);
    let mut peaks = vec![0; seats];
    let mut largest_gap = 0;
    const STEP: u32 = 30;
    assert!(STEP.is_multiple_of(report.sample_step));
    for start in (0..=report.window_ticks).step_by(STEP as usize) {
        idle.advance_ticks(start - idle.current_tick().0 as u32);
        let mut game = idle.clone();
        for (&target, &seat) in expansions {
            game.issue_frame_command(seat, Command::Survey { target })
                .unwrap();
        }
        let mut arrivals = game
            .state()
            .transits
            .iter()
            .map(|flight| (flight.eta_tick.0, flight.player_id, flight.destination_id))
            .collect::<Vec<_>>();
        arrivals.sort_unstable();
        for (tick, seat, target) in arrivals {
            game.advance_ticks((tick - game.current_tick().0) as u32);
            game.issue_frame_command(seat, Command::Claim { target })
                .unwrap();
        }
        assert_eq!(game.state().transits.len(), expansions.len());
        let mut times = vec![0; seats];
        for t in &game.state().transits {
            assert_eq!(t.kind, TransitKind::Claim);
            // Twin-moon access is measured by the slower of the two claims.
            let i = usize::from(t.player_id.0 - 1);
            times[i] = times[i].max(t.eta_tick.0 as u32 - start);
            peaks[i] = peaks[i].max(times[i]);
            assert!(times[i] <= check.seat_ticks[i]);
        }
        times.sort_unstable();
        let last = *times.last().unwrap();
        largest_gap = largest_gap.max(last - times[0]);
        assert!(last <= check.time_limit.unwrap());
        game.advance_ticks(start + last - game.current_tick().0 as u32);
        for (&target, &seat) in expansions {
            assert_eq!(
                game.state().locations[target as usize - 1].controller,
                Some(seat)
            );
        }
    }
    assert!(largest_gap <= check.max_gap);
    if STEP == report.sample_step {
        assert_eq!(peaks, check.seat_ticks);
        assert_eq!(largest_gap, check.max_gap);
    }
}

#[test]
fn two_seat_seed_42_hashes_include_sensor_memory_at_tick_700() {
    let hashes = [MatchMode::Skirmish, MatchMode::Full].map(|mode| {
        let mut g = game(mode, 2);
        g.advance_ticks(700);
        // The rival's only purchase at this tick was Defense 2. A pre-catalog
        // save records only the level and must restore exactly the same frame.
        let mut previous = g.snapshot();
        previous.state.players[1].research.completed.clear();
        let legacy = GameSession::from_snapshot(previous);
        assert_eq!(frame(&g, 2), frame(&legacy, 2));
        (legacy.state_hash(), g.state_hash())
    });
    assert_eq!(
        hashes,
        [
            (17348730790233114667, 17863665077060548703),
            (12915011218600067182, 14733815657577102242),
        ]
    );
}

#[test]
fn survey_is_private_and_live_third_party_capture_requires_sensors() {
    let mut g = tactical();
    let b = home(&g, 2);
    let unseen = frame(&g, 3);
    g.issue_frame_command(PLAYER, Command::Survey { target: b })
        .unwrap();
    assert_eq!(frame(&g, 3), unseen);
    g.advance_ticks(150);
    assert_eq!(
        frame(&g, 1)
            .bodies
            .iter()
            .find(|x| x.id == b)
            .unwrap()
            .owner_id,
        Some(PlayerId(2))
    );
    assert_eq!(
        frame(&g, 3)
            .bodies
            .iter()
            .find(|x| x.id == b)
            .unwrap()
            .owner_id,
        None
    );
    // Change a previously surveyed owner's military and stocks beyond both viewers' footprints.
    let mut s = g.snapshot();
    let l = s
        .state
        .locations
        .iter_mut()
        .find(|l| l.location_id == b)
        .unwrap();
    l.military.forces.troops = 50;
    l.stockpiles.volatiles = 9999;
    let changed = GameSession::from_snapshot(s);
    for seat in [1, 3] {
        assert_eq!(frame(&g, seat), frame(&changed, seat));
    }
    let mut s = g.snapshot();
    // Two actual sieges complete on one tick. Seat three observes only the colony.
    let near = home(&g, 3);
    let colony = s
        .state
        .locations
        .iter()
        .find(|l| l.orbit.unwrap().parent == Some(near))
        .unwrap()
        .location_id;
    s.config.balance.skirmish.as_mut().unwrap().sensor_radius = 65;
    // Capture two colonies so neither occupation ends with homeworld loss.
    let distant = s
        .state
        .locations
        .iter()
        .find(|l| l.orbit.unwrap().parent == Some(b))
        .unwrap()
        .location_id;
    for target in [colony, distant] {
        let l = s
            .state
            .locations
            .iter_mut()
            .find(|l| l.location_id == target)
            .unwrap();
        l.territory = TerritoryState::Owned;
        l.controller = Some(PlayerId(2));
        l.military.siege = Some(Siege {
            landing_deferred: false,
            hold_ticks: None,
            attacker: PLAYER,
            forces: Forces {
                ships: 2,
                troops: 2,
            },
            capture_at: Some(TickId(151)),
        });
    }
    let mut g = GameSession::from_snapshot(s);
    g.advance_tick();
    for seat in [3, 4] {
        let f = frame(&g, seat);
        assert_eq!(
            f.events.iter().any(|e| e.kind == "foreign_world_captured"
                && e.body == Some(colony)
                && e.actor_id == Some(PLAYER)
                && e.target_id == Some(PlayerId(2))),
            seat == 3
        );
        assert!(!f.events.iter().any(|e| e.kind == "world_lost"));
        assert_eq!(
            f,
            frame(
                &GameSession::from_snapshot_json(&g.snapshot_json().unwrap()).unwrap(),
                seat
            )
        );
    }
}

#[test]
fn third_party_fights_orbital_holder_and_starts_a_fresh_surface_hold() {
    for (seats, ships, won) in [(3, 1, false), (3, 8, true), (4, 1, false), (4, 8, true)] {
        let g = tactical_with_seats(seats);
        let body = home(&g, 2);
        let mut s = g.snapshot();
        let t = flight(&g, 3, 2, ships, 30);
        s.state.transits.push(t);
        let l = s
            .state
            .locations
            .iter_mut()
            .find(|l| l.location_id == body)
            .unwrap();
        l.military.siege = Some(Siege {
            landing_deferred: false,
            hold_ticks: None,
            attacker: PLAYER,
            forces: Forces {
                ships: 3,
                troops: 15,
            },
            capture_at: Some(TickId(50)),
        });
        let mut g = GameSession::from_snapshot(s);
        g.advance_tick();
        let battle = frame(&g, 3)
            .bodies
            .into_iter()
            .find(|b| b.id == body)
            .unwrap()
            .contest
            .unwrap()
            .engagement
            .unwrap();
        assert_eq!(
            (
                battle.attacker.id,
                battle.defender.id,
                battle.defender.fixed
            ),
            (PlayerId(3), PLAYER, 0)
        );
        g.advance_ticks(battle.forecast.ticks);
        let f = frame(&g, 2);
        let contest = f
            .bodies
            .iter()
            .find(|b| b.id == body)
            .unwrap()
            .contest
            .as_ref()
            .unwrap();
        assert_eq!(contest.attacker_id, if won { PlayerId(3) } else { PLAYER });
        assert_eq!(
            contest.remaining_ticks,
            Some(if won {
                u64::from(g.config().balance.war().unwrap().hold)
            } else {
                50 - g.current_tick().0
            })
        );
        let fight = frame(&g, 3)
            .events
            .into_iter()
            .find(|e| e.kind == if won { "orbit_won" } else { "orbit_lost" })
            .unwrap();
        assert_eq!(fight.target_id, Some(PLAYER));
        if won {
            let landing = frame(&g, 3)
                .events
                .into_iter()
                .find(|e| e.kind == "landing_won")
                .unwrap();
            assert_eq!(landing.target_id, Some(PlayerId(2)));
        }
    }
}

#[test]
fn material_exchange_quotes_limits_and_accounting() {
    let mut g = tactical();
    let trade = |amount| Command::Exchange {
        give: Common,
        get: Volatiles,
        amount,
    };
    let before = frame(&g, 1);
    let q = g.preview(PLAYER, trade(2)).unwrap();
    assert!(q.enabled);
    assert_eq!(q.cost.common, 10);
    let limit = before
        .exchange
        .unwrap()
        .into_iter()
        .find(|o| o.give == Common && o.get == Volatiles)
        .unwrap()
        .max;
    for invalid in [
        trade(0),
        trade(limit + 1),
        trade(u32::MAX),
        Command::Exchange {
            give: Rare,
            get: Rare,
            amount: 1,
        },
    ] {
        let hash = g.state_hash();
        assert!(!g.preview(PLAYER, invalid.clone()).unwrap().enabled);
        assert!(g.issue_frame_command(PLAYER, invalid).is_err());
        assert_eq!(hash, g.state_hash());
    }
    g.issue_frame_command(PLAYER, trade(limit)).unwrap();
    let after = frame(&g, 1);
    assert_eq!(
        after.stockpiles.common,
        before.stockpiles.common - 5 * limit
    );
    assert_eq!(
        after.stockpiles.volatiles,
        before.stockpiles.volatiles + limit
    );
    assert!(
        after
            .events
            .iter()
            .any(|e| e.kind == "exchange_made" && e.actor_id == Some(PLAYER))
    );
    assert!(
        !frame(&g, 2)
            .events
            .iter()
            .any(|e| e.kind == "exchange_made")
    );
    for tier_gate in [true, false] {
        let mut s = tactical().snapshot();
        if tier_gate {
            s.state.players[0].model_tier = 1
        } else {
            s.state.players[0].defeated = true
        }
        let mut g = GameSession::from_snapshot(s);
        assert!(
            frame(&g, 1)
                .exchange
                .unwrap()
                .iter()
                .all(|o| !o.enabled && o.reason.is_some())
        );
        assert!(g.issue_frame_command(PLAYER, trade(1)).is_err());
    }
}

#[test]
fn table_sentences_name_the_acting_seat_and_preserve_duel_text() {
    use starforge_core::EventRecord;
    for seats in 2..=4 {
        let g = game(MatchMode::Skirmish, seats);
        let mut s = g.snapshot();
        let source = PlayerId(seats as u8);
        for (id, kind) in [
            (
                PLAYER,
                EventKind::CraftSighted {
                    source: Some(source),
                    contact: 73,
                    kind: TransitKind::Fleet,
                    destination: home(&g, 1),
                    incoming: false,
                },
            ),
            (
                source,
                EventKind::TrainingRunStarted {
                    target_tier: 2,
                    required_training_throughput: 60,
                    required_ticks: 30,
                },
            ),
        ] {
            s.event_log.push(EventRecord {
                tick_id: TickId(0),
                player_id: Some(id),
                kind,
            });
        }
        let f = frame(&GameSession::from_snapshot(s), 1);
        let name = &f.players[seats - 1].name;
        for (kind, duel, table) in [
            (
                "rival_fleet_sighted",
                "Rival fleet sighted.",
                format!("{name}'s fleet sighted."),
            ),
            (
                "rival_training_started",
                "The rival started training for Analytical",
                format!("{name} started training for Analytical"),
            ),
        ] {
            let e = f.events.iter().find(|e| e.kind == kind).unwrap();
            assert_eq!(e.text, if seats == 2 { duel } else { &table });
            assert_eq!(e.actor_id, Some(source));
        }
    }
}

#[test]
fn crowded_matches_are_deterministic_and_all_bot_commands_validate() {
    for n in [3, 4] {
        for mode in [MatchMode::Skirmish, MatchMode::Full] {
            let seats = [Standard, Easy, Aggressor, Standard];
            let mut snapshot = game(mode, n).snapshot();
            let config = snapshot.config.balance.skirmish.as_mut().unwrap();
            config.bot_players = snapshot.scenario.player_ids.clone();
            config.personalities = config.bot_players.iter().copied().zip(seats).collect();
            let mut a = GameSession::from_snapshot(snapshot.clone());
            let mut b = GameSession::from_snapshot(snapshot);
            for g in [&mut a, &mut b] {
                g.advance_ticks(if mode == MatchMode::Full { 4800 } else { 3600 });
                assert_ne!(g.state().victory, VictoryState::Ongoing);
                assert!(
                    !g.event_log()
                        .iter()
                        .any(|e| matches!(e.kind, EventKind::CommandRejected { .. }))
                );
            }
            if mode == MatchMode::Full {
                assert!(
                    a.event_log()
                        .iter()
                        .any(|e| matches!(e.kind, EventKind::MiningChanged { .. }))
                );
            }
            assert_eq!(a.state_hash(), b.state_hash());
            assert_eq!(a.replay_log(), b.replay_log());
        }
    }
}

#[test]
fn homeworld_loss_eliminates_even_with_colonies_before_other_arrivals_at_every_table_size() {
    for n in 2..=4 {
        let mut g = game(MatchMode::Full, n);
        for seat in 2..=n as u8 {
            let victim = PlayerId(seat);
            let last = home(&g, seat);
            let mut snap = g.snapshot();
            snap.config
                .balance
                .skirmish
                .as_mut()
                .unwrap()
                .bot_players
                .clear();
            let next = snap.state.tick_id.next();
            let fleet = |arrival| TransitState {
                player_id: victim,
                eta_tick: arrival,
                ..flight(&g, seat, 1, 5, 5)
            };
            snap.state
                .transits
                .extend([fleet(next), fleet(next.next())]);
            let siege = |attacker, capture_at| Siege {
                landing_deferred: false,
                attacker,
                capture_at,
                hold_ticks: Some(g.config().balance.war().unwrap().hold),
                forces: Forces {
                    ships: 2,
                    troops: 2,
                },
            };
            let colony = snap
                .state
                .locations
                .iter_mut()
                .find(|l| l.orbit.unwrap().parent == Some(last))
                .unwrap();
            colony.controller = Some(victim);
            colony.territory = TerritoryState::Owned;
            colony.relay_status = RelayStatus::Connected;
            colony.military.siege = Some(siege(PLAYER, Some(next.next())));
            let colony_id = colony.location_id;
            for location in &mut snap.state.locations {
                if location.location_id == last {
                    location.military.siege = Some(siege(PLAYER, Some(next)));
                    location.relay_status = RelayStatus::Disconnected;
                    location.relay_restore_at = Some(next.next());
                } else if location.controller == Some(PLAYER) {
                    location.military.siege = Some(siege(victim, None));
                }
            }
            g = GameSession::from_snapshot(snap);
            g.advance_tick();
            for viewer in 1..=n as u8 {
                let f = frame(&g, viewer);
                let defeated = &f.players[usize::from(seat - 1)];
                assert_eq!(defeated.defeated_tick, Some(next.0));
                assert_eq!(defeated.worlds, 0);
                let events: Vec<_> = f
                    .events
                    .iter()
                    .filter(|e| e.kind == "player_defeated" && e.actor_id == Some(victim))
                    .collect();
                assert_eq!(events.len(), 1);
                assert_eq!(
                    (events[0].tick, events[0].target_id),
                    (next.0, Some(PLAYER))
                );
                if viewer == seat {
                    assert_eq!(defeated.home, Some(last));
                }
            }
            let abandoned = g
                .state()
                .locations
                .iter()
                .find(|l| l.location_id == colony_id)
                .unwrap();
            assert_eq!(abandoned.territory, TerritoryState::Neutral);
            assert!(abandoned.controller.is_none() && abandoned.military.siege.is_none());
            assert!(
                g.state()
                    .transits
                    .iter()
                    .any(|t| t.origin_id == colony_id && t.player_id == PLAYER)
            );
            assert!(g.state().players[usize::from(seat - 1)].visibility.surveys[&last].connected);
            assert!(g.state().transits.iter().all(|t| t.player_id != victim));
            assert!(g.state().locations.iter().all(|l| {
                l.military
                    .siege
                    .as_ref()
                    .is_none_or(|s| s.attacker != victim)
            }));
            assert_eq!(
                frame(&g, 1)
                    .bodies
                    .iter()
                    .find(|b| b.id == last)
                    .unwrap()
                    .connected,
                Some(true)
            );
            assert_eq!(g.victory_path(), (seat as usize == n).then_some("conquest"));
            g = GameSession::from_snapshot_json(&g.snapshot_json().unwrap()).unwrap();
        }
        for seat in 1..=n as u8 {
            let result = frame(&g, seat).r#match.outcome.unwrap();
            assert_eq!(
                (result.winner_id, result.path.as_str()),
                (PLAYER, "conquest")
            );
        }
    }
}

#[test]
fn exchange_uses_connected_pool_or_richest_local_depot() {
    for connected in [true, false] {
        let mut s = tactical().snapshot();
        let home = s
            .state
            .locations
            .iter_mut()
            .find(|l| l.controller == Some(PLAYER))
            .unwrap();
        home.relay_status = RelayStatus::Disconnected;
        home.stockpiles.common_materials = 1500;
        home.stockpiles.volatiles = 0;
        let home_id = home.location_id;
        let colony = s
            .state
            .locations
            .iter_mut()
            .find(|l| l.controller.is_none())
            .unwrap();
        colony.territory = TerritoryState::Owned;
        colony.controller = Some(PLAYER);
        colony.relay_status = if connected {
            RelayStatus::Connected
        } else {
            RelayStatus::Disconnected
        };
        colony.stockpiles.common_materials = 200;
        let mut g = GameSession::from_snapshot(s);
        let trade = Command::Exchange {
            give: Common,
            get: Volatiles,
            amount: 10,
        };
        let stock = |g: &GameSession| {
            g.state()
                .locations
                .iter()
                .find(|l| l.location_id == home_id)
                .unwrap()
                .stockpiles
                .clone()
        };
        let before = stock(&g);
        let pool = frame(&g, 1).stockpiles;
        g.issue_frame_command(PLAYER, trade).unwrap();
        if connected {
            assert_eq!(stock(&g), before);
            assert_eq!(frame(&g, 1).stockpiles.common, pool.common - 50);
        } else {
            assert_eq!(stock(&g).common_materials, before.common_materials - 50);
            assert_eq!(stock(&g).volatiles, 10);
            assert_eq!(frame(&g, 1).stockpiles, pool);
        }
    }
}

#[test]
fn every_seats_frames_stay_free_of_removed_rules_through_a_full_match() {
    let mut snap = game(MatchMode::Full, 3).snapshot();
    let bot = snap.config.balance.skirmish.as_mut().unwrap();
    bot.bot_players = snap.scenario.player_ids.clone();
    bot.personalities = bot
        .bot_players
        .iter()
        .copied()
        .zip([Aggressor, Easy, Standard])
        .collect();
    let mut g = GameSession::from_snapshot(snap);
    let mut cursors = [0; 3];
    loop {
        for (i, cursor) in cursors.iter_mut().enumerate() {
            let f = g.frame(PlayerId(i as u8 + 1), *cursor).unwrap();
            let wire = serde_json::to_string(&f).unwrap().to_lowercase();
            for obsolete in ["capital", "collaps", "relocat", "nexus", "relay_uplink"] {
                assert!(
                    !wire.contains(obsolete),
                    "seat {} tick {} contains {obsolete}",
                    i + 1,
                    f.tick
                );
            }
            for options in f.bodies.iter().filter_map(|b| b.mining.as_ref()) {
                assert_eq!(options.len(), 3);
                assert_eq!(options.iter().filter(|o| o.active).count(), 1);
            }
            *cursor = f.next_event_index;
        }
        if g.state().victory != VictoryState::Ongoing {
            break;
        }
        assert!(g.current_tick().0 < 4800);
        g.advance_tick();
    }
}

#[test]
fn third_sovereign_interrupts_a_landing_and_the_surviving_holder_resumes() {
    let g = tactical_with_seats(3);
    let target = home(&g, 2);
    let mut s = g.snapshot();
    let l = s
        .state
        .locations
        .iter_mut()
        .find(|l| l.location_id == target)
        .unwrap();
    l.military.forces = Forces {
        ships: 0,
        troops: 6,
    };
    s.state.transits.push(flight(&g, 1, 2, 6, 6));
    let mut challenger = flight(&g, 3, 2, 1, 0);
    challenger.transit_id += 1;
    challenger.eta_tick = TickId(3);
    s.state.transits.push(challenger);
    let mut g = GameSession::from_snapshot(s);
    g.advance_ticks(3);
    let contest = |g: &GameSession| {
        frame(g, 2)
            .bodies
            .into_iter()
            .find(|b| b.id == target)
            .unwrap()
            .contest
            .unwrap()
    };
    let c = contest(&g);
    assert_eq!(c.stage, "orbit_battle");
    assert!(c.options.is_none());
    let b = c.engagement.unwrap();
    assert_eq!(b.defender.id, PLAYER);
    g.advance_ticks(b.forecast.ticks);
    let c = contest(&g);
    assert_eq!(c.stage, "surface_battle");
    assert_eq!(c.attacker_id, PLAYER);
    assert_eq!(c.engagement.unwrap().next_round_ticks, 3);
}
