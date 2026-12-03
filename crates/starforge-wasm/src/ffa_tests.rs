//! Competitive seat identities, private observations and the transitions that only arise in a crowd.
use super::*;
use starforge_core::{
    CommandCollapseState, EventKind, RelayStatus, TerritoryState, TickId, TransitKind,
    TransitState, VictoryState,
    config::Personality::*,
    escalation::{IncidentState, Salvo, StrikeYield},
    frame::{Frame, Owner},
    orbit,
    session::exchange::Material::*,
    war::{Forces, Siege},
};

fn game(mode: MatchMode, n: usize) -> GameSession {
    new_game_with_rivals(42, mode, &vec![Easy; n - 1]).unwrap()
}

fn tactical() -> GameSession {
    let mut s = game(MatchMode::Full, 4).snapshot();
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
    g.state().players[usize::from(id - 1)].capital.unwrap()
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
                        "id you name colour personality model worlds home training collapse defeated defeated_tick",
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
                    if b["overdrive"].is_object() {
                        keys(
                            &b["overdrive"],
                            "on effect enabled reason delta would_unstall",
                        );
                        if b["overdrive"]["enabled"] == true {
                            keys(&b["overdrive"]["delta"], "energy capacity throughput");
                        }
                        assert_eq!(b["overdrive"]["would_unstall"], false);
                    }
                }
                for event in f["events"].as_array().unwrap() {
                    assert_eq!(event.get("strike"), Some(&serde_json::Value::Null));
                }
                if n == 1 {
                    assert!(f["rival"].is_null() && f["collapse"].is_null());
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
                "attacker attacker_id stage forces remaining_ticks hold_ticks",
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
            snap.state.players[0].capital = None;
            snap.state.players[0].collapse = CommandCollapseState::Collapsing {
                ticks_remaining: 110,
            };
            let fallen = GameSession::from_snapshot(snap.clone());
            let f = serde_json::to_value(frame(&fallen, 1)).unwrap();
            keys(&f["collapse"], "suggested remaining_ticks penalty");
            assert_eq!(f["players"][0]["collapse"], f["collapse"]);
            assert_eq!(f["exchange"].as_array().unwrap().len(), 6);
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
                let mut neighbours = vec![];
                assert_eq!(bodies.iter().filter(|b| b.site.is_some()).count(), 3);
                for capital in bodies.iter().filter(|b| b.homeworld_of.is_some()) {
                    let id = capital.location_id;
                    let closest = |test: fn(&starforge_core::StartingLocation) -> bool| {
                        bodies
                            .iter()
                            .filter(|b| b.location_id != id && test(b))
                            .min_by_key(|b| dist(id, b.location_id))
                            .unwrap()
                    };
                    let rival = closest(|b| b.homeworld_of.is_some());
                    let m = closest(|b| b.kind == starforge_core::LocationKind::Moon);
                    let b = closest(|b| b.kind == starforge_core::LocationKind::BarrenWorld);
                    for (range, v) in [
                        (&mut nearest, dist(id, rival.location_id)),
                        (&mut moon, dist(id, m.location_id)),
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
                    assert_eq!(m.orbit.unwrap().parent, Some(id));
                    neighbours.push((
                        capital.orbital_slots,
                        m.orbital_slots,
                        b.orbital_slots,
                        m.build_capacity.clone(),
                        b.build_capacity.clone(),
                    ));
                }
                assert!(neighbours.windows(2).all(|w| w[0] == w[1]));
                if n > 2 {
                    assert_eq!(
                        bodies.len(),
                        n * (if mode == MatchMode::Full { 8 } else { 7 }) + 3
                    );
                }
            }
        }
        println!(
            "{n} seats: nearest home {nearest:?}, moon {moon:?}, barren {barren:?}, all singular sites {sites:?}"
        );
        assert!(nearest.1 - nearest.0 <= 4 && moon.1 - moon.0 <= 4 && barren.1 - barren.0 <= 4);
    }
}

#[test]
fn two_seat_seed_42_hashes_include_sensor_memory_at_tick_700() {
    for (mode, hash) in [
        (MatchMode::Skirmish, 0xf8764e1c392b18e6),
        (MatchMode::Full, 0x5061fe2a27312d60),
    ] {
        let mut g = game(mode, 2);
        g.advance_ticks(700);
        assert_eq!(g.state_hash(), hash);
    }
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
    for target in [colony, b] {
        let l = s
            .state
            .locations
            .iter_mut()
            .find(|l| l.location_id == target)
            .unwrap();
        l.territory = TerritoryState::Owned;
        l.controller = Some(PlayerId(2));
        l.military.siege = Some(Siege {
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
        let cap = f
            .events
            .iter()
            .find(|e| e.kind == "foreign_capital_fell")
            .unwrap();
        assert_eq!(cap.body, Some(b));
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
    for (ships, won) in [(1, false), (8, true)] {
        let g = tactical();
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
            hold_ticks: None,
            attacker: PLAYER,
            forces: Forces {
                ships: 3,
                troops: 15,
            },
            capture_at: Some(TickId(10)),
        });
        let mut g = GameSession::from_snapshot(s);
        g.advance_tick();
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
        assert_eq!(contest.remaining_ticks, Some(if won { 132 } else { 9 }));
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
    for gate in 0..4 {
        let mut s = tactical().snapshot();
        let cap = s.state.players[0].capital;
        match gate {
            0 => s.state.players[0].model_tier = 1,
            1 => s.state.players[0].collapse = CommandCollapseState::Defeated,
            2 => s.state.players[0].capital = None,
            _ => {
                s.state
                    .locations
                    .iter_mut()
                    .find(|l| Some(l.location_id) == cap)
                    .unwrap()
                    .relay_status = RelayStatus::Disconnected
            }
        };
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
fn emergency_trades_fund_the_suggested_relocation_from_the_same_pool() {
    use starforge_core::{ResourceStockpiles, bot};
    for connected in [true, false] {
        let g = tactical();
        let capital = home(&g, 1);
        let mut s = g.snapshot();
        let moon = s
            .state
            .locations
            .iter()
            .find(|l| l.orbit.unwrap().parent == Some(capital))
            .unwrap()
            .location_id;
        let refuge = s
            .state
            .locations
            .iter()
            .find(|l| l.controller.is_none() && l.orbit.unwrap().parent.is_none())
            .unwrap()
            .location_id;
        let home_infra = s
            .state
            .locations
            .iter()
            .find(|l| l.location_id == capital)
            .unwrap()
            .infrastructure
            .clone();
        for l in &mut s.state.locations {
            if l.location_id == capital {
                l.military.siege = Some(Siege {
                    hold_ticks: None,
                    attacker: PlayerId(2),
                    forces: Forces {
                        ships: 3,
                        troops: 2,
                    },
                    capture_at: Some(TickId(1)),
                });
            } else if [moon, refuge].contains(&l.location_id) {
                l.controller = Some(PLAYER);
                l.territory = TerritoryState::Owned;
                l.infrastructure.clone_from(&home_infra);
                l.relay_status = if connected {
                    RelayStatus::Connected
                } else {
                    RelayStatus::Disconnected
                };
            }
        }
        let mut g = GameSession::from_snapshot(s);
        g.advance_tick();
        assert!(frame(&g, 1).collapse.is_some());
        let mut s = g.snapshot();
        let materials = ResourceStockpiles {
            common_materials: 0,
            volatiles: 1800,
            rare_materials: 3000,
        };
        s.state.players[0].collapse = CommandCollapseState::Collapsing {
            ticks_remaining: 110,
        };
        s.state.players[0].treasury = if connected {
            materials.clone()
        } else {
            Default::default()
        };
        for l in s
            .state
            .locations
            .iter_mut()
            .filter(|l| l.controller == Some(PLAYER))
        {
            l.stockpiles = if !connected && l.location_id == refuge {
                materials.clone()
            } else {
                Default::default()
            };
        }
        let mut g = GameSession::from_snapshot(s);
        let relocate = Command::RelocateCapital { body: refuge };
        assert!(!g.preview(PLAYER, relocate.clone()).unwrap().enabled);
        assert_eq!(frame(&g, 1).collapse.unwrap().suggested, None);
        // Neither material alone covers the common shortfall. The bot must
        // preserve the rare and volatiles needed for the relocation itself.
        for (give, amount) in [(Rare, 520), (Volatiles, 160)] {
            let f = frame(&g, 1);
            let cmd = Command::Exchange {
                give,
                get: Common,
                amount,
            };
            assert_eq!(bot::decide(&f, 1.try_into().unwrap()), Some(cmd.clone()));
            assert!(g.preview(PLAYER, cmd.clone()).unwrap().enabled);
            g.issue_frame_command(PLAYER, cmd).unwrap();
        }
        let f = frame(&g, 1);
        assert_eq!(f.collapse.as_ref().unwrap().suggested, Some(refuge));
        let mut missing_capital = g.snapshot();
        missing_capital.state.players[0].capital = None;
        assert_eq!(
            frame(&GameSession::from_snapshot(missing_capital), 1)
                .collapse
                .unwrap()
                .suggested,
            Some(refuge)
        );
        assert_eq!(f.players[0].collapse, f.collapse);
        assert_eq!(
            frame(&g, 2).players[0].collapse.as_ref().unwrap().suggested,
            None
        );
        let moon_option = &f.bodies.iter().find(|b| b.id == moon).unwrap().relocate;
        assert_eq!(moon_option.as_ref().unwrap().enabled, connected);
        let paid = f
            .bodies
            .iter()
            .find(|b| b.id == refuge)
            .unwrap()
            .local_stock
            .as_ref()
            .unwrap_or(&f.stockpiles);
        assert_eq!((paid.common, paid.volatiles, paid.rare), (680, 1000, 400));
        assert!(g.preview(PLAYER, relocate.clone()).unwrap().enabled);
        assert_eq!(
            bot::decide(&f, 1.try_into().unwrap()),
            Some(relocate.clone())
        );
        g.issue_frame_command(PLAYER, relocate).unwrap();
        assert_eq!(frame(&g, 1).collapse.unwrap().suggested, None);
        g.advance_ticks(88);
        assert_eq!(home(&g, 1), refuge);
        assert!(frame(&g, 1).collapse.is_none());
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
fn defeat_records_the_current_holder_even_after_the_capital_changes_hands_again() {
    let g = tactical();
    let cap = home(&g, 1);
    let moon = g
        .state()
        .locations
        .iter()
        .find(|l| l.orbit.unwrap().parent == Some(cap))
        .unwrap()
        .location_id;
    let mut s = g.snapshot();
    let refuge = s
        .state
        .locations
        .iter_mut()
        .find(|l| l.location_id == moon)
        .unwrap();
    refuge.controller = Some(PLAYER);
    refuge.territory = TerritoryState::Owned;
    for (holder, tick) in [(2, 1), (3, 2), (4, 3)] {
        s.state
            .locations
            .iter_mut()
            .find(|l| l.location_id == cap)
            .unwrap()
            .military
            .siege = Some(Siege {
            hold_ticks: None,
            attacker: PlayerId(holder),
            forces: Forces {
                ships: 3,
                troops: 4,
            },
            capture_at: Some(TickId(tick)),
        });
        if holder == 3 {
            s.state.players[0].collapse = CommandCollapseState::Collapsing { ticks_remaining: 1 };
        }
        let mut g = GameSession::from_snapshot(s);
        g.advance_tick();
        s = g.snapshot();
    }
    let g = GameSession::from_snapshot(s.clone());
    // Exercise the previous snapshot format, including the cached private feeds.
    s.state.players[0].elimination_worlds.clear();
    let mut old = serde_json::to_value(s).unwrap();
    for event in old["event_log"].as_array_mut().unwrap() {
        if let Some(defeat) = event["kind"]
            .get_mut("PlayerDefeated")
            .and_then(Value::as_object_mut)
        {
            defeat.remove("captor");
        }
    }
    for log in old["seat_events"]["by_player"]
        .as_object_mut()
        .unwrap()
        .values_mut()
    {
        for e in log
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .filter(|e| e["kind"] == "player_defeated")
        {
            e["target_id"] = Value::Null;
        }
    }
    let restored = GameSession::from_snapshot_json(&old.to_string()).unwrap();
    for viewer in 1..=4 {
        let f = frame(&g, viewer);
        assert_eq!(f, frame(&restored, viewer));
        let defeat = f
            .events
            .iter()
            .find(|e| e.kind == "player_defeated")
            .unwrap();
        assert_eq!(
            (defeat.actor_id, defeat.target_id),
            (Some(PLAYER), Some(PlayerId(3)))
        );
        if viewer == 1 {
            let out = f.r#match.outcome.unwrap();
            assert_eq!(out.tick, 2);
            assert_eq!(
                out.worlds.iter().map(|w| w.worlds).collect::<Vec<_>>(),
                [0, 1, 2, 1]
            );
        }
    }
}

#[test]
fn defeat_cleanup_continuation_and_both_victory_paths() {
    let g = tactical();
    let mut s = g.snapshot();
    let dead = home(&g, 1);
    s.state.players[0].capital = None;
    s.state.players[0].collapse = CommandCollapseState::Collapsing { ticks_remaining: 1 };
    let mut salvo = flight(&g, 1, 2, 1, 1);
    salvo.eta_tick = TickId(20);
    salvo.kind = TransitKind::StrategicStrike;
    salvo.salvo = Some(Salvo {
        r#yield: StrikeYield::Cripple,
        warheads: 1,
    });
    s.state.transits.push(salvo.clone());
    let mut fleet = flight(&g, 1, 3, 2, 2);
    fleet.eta_tick = TickId(110);
    fleet.transit_id = 72;
    s.state.transits.push(fleet);
    let target = home(&g, 2);
    let l = s
        .state
        .locations
        .iter_mut()
        .find(|l| l.location_id == target)
        .unwrap();
    l.military.siege = Some(Siege {
        hold_ticks: None,
        attacker: PLAYER,
        forces: Forces {
            ships: 2,
            troops: 3,
        },
        capture_at: Some(TickId(100)),
    });
    // A surviving third party blockading a defeated seat keeps its fleet.
    s.state
        .locations
        .iter_mut()
        .find(|l| l.location_id == dead)
        .unwrap()
        .military
        .siege = Some(Siege {
        hold_ticks: None,
        attacker: PlayerId(3),
        forces: Forces {
            ships: 3,
            troops: 4,
        },
        capture_at: None,
    });
    let contested = home(&g, 3);
    let l = s
        .state
        .locations
        .iter_mut()
        .find(|l| l.location_id == contested)
        .unwrap();
    l.military.siege = Some(Siege {
        hold_ticks: None,
        attacker: PlayerId(4),
        forces: Forces {
            ships: 2,
            troops: 2,
        },
        capture_at: Some(TickId(90)),
    });
    l.friction.incident = Some(IncidentState {
        id: 37,
        family: starforge_core::InfrastructureKind::Datacenter,
        cause: "Cooling failure".into(),
        opened: 0,
        deadline: 24,
        cascade: true,
    });
    salvo.player_id = PlayerId(4);
    salvo.transit_id = 73;
    s.state.transits.push(salvo);
    let mut g = GameSession::from_snapshot(s);
    let mut twin = GameSession::from_snapshot_json(&g.snapshot_json().unwrap()).unwrap();
    for ticks in [1, 10, 30] {
        g.advance_ticks(ticks);
        twin.advance_ticks(ticks);
        assert_eq!(g.state_hash(), twin.state_hash());
        if ticks == 1 {
            assert!(g.state().transits.iter().any(|t| t.player_id == PlayerId(3)
                && t.origin_id == dead
                && t.destination_id == contested
                && t.forces
                    == Some(Forces {
                        ships: 3,
                        troops: 4
                    })));
        }
        for seat in 1..=4 {
            assert_eq!(frame(&g, seat), frame(&twin, seat));
        }
    }
    assert_eq!(g.state().victory, VictoryState::Ongoing);
    for id in 1..=4 {
        let f = frame(&g, id);
        let e = f
            .events
            .iter()
            .find(|e| e.kind == "player_defeated")
            .unwrap();
        assert_eq!(e.actor_id, Some(PLAYER));
        assert_eq!(e.target_id, None);
        if id == 1 {
            assert_eq!(
                f.r#match
                    .outcome
                    .as_ref()
                    .unwrap()
                    .worlds
                    .iter()
                    .map(|s| s.worlds)
                    .collect::<Vec<_>>(),
                [0, 1, 1, 1]
            );
        }
        assert_eq!(f.players[0].defeated_tick, Some(1));
        assert_eq!(f.r#match.outcome.is_some(), id == 1);
        assert_eq!(
            e.actor,
            Some(if id == 1 { Owner::You } else { Owner::Rival })
        );
    }
    let evacuation = frame(&g, 3)
        .events
        .into_iter()
        .find(|e| e.text.contains("blockading fleet is returning"))
        .unwrap();
    let name = &g
        .state()
        .locations
        .iter()
        .find(|l| l.location_id == contested)
        .unwrap()
        .name;
    assert!(evacuation.text.ends_with(&format!("returning to {name}.")));
    let l = g
        .state()
        .locations
        .iter()
        .find(|l| l.location_id == dead)
        .unwrap();
    assert_eq!(l.controller, None);
    assert!(l.hostile_remnant.is_some());
    assert!(g.state().transits.iter().all(|t| t.player_id != PLAYER));
    assert!(g.state().locations.iter().all(|b| {
        b.military
            .siege
            .as_ref()
            .is_none_or(|s| s.attacker != PLAYER)
    }));
    assert!(
        g.issue_frame_command(PLAYER, Command::Survey { target: dead })
            .is_err()
    );
    let mut simulator = Simulator {
        session: Some(g.clone()),
    };
    let step = br#"{"op":"step","ticks":4}"#;
    let tick = g.current_tick().0;
    assert_eq!(simulator.dispatch(step)["tick"], tick);
    assert_eq!(simulator.dispatch_for(PlayerId(3), step)["tick"], tick + 4);
    let view = simulator.dispatch_for(PlayerId(3), br#"{"op":"frame","events_from":0}"#);
    assert_eq!(view["frame"]["you"], 3);
    let trade = br#"{"op":"command","command":{"type":"exchange","give":"common","get":"rare","amount":1}}"#;
    assert_eq!(simulator.dispatch(trade)["ok"], false);
    assert_eq!(simulator.dispatch_for(PlayerId(4), trade)["ok"], true);
    // Model wins outright among surviving seats.
    let mut s = g.snapshot();
    s.config.balance.final_tier = 3;
    let r = s.config.balance.training_tiers.get_mut(&3).unwrap();
    r.required_throughput = 0;
    r.minimum_worlds = 1;
    s.state.players[3].training = Some(starforge_core::TrainingRunState {
        exposure_used: false,
        stalled: false,
        target_tier: 3,
        progress_ticks: 9,
        required_ticks: 10,
        required_training_throughput: 0,
        ascension_site_location_id: None,
    });
    let mut model = GameSession::from_snapshot(s);
    model.advance_tick();
    assert_eq!(model.victory_path(), Some("model"));
    assert_eq!(
        frame(&model, 4).r#match.outcome.unwrap().winner_id,
        PlayerId(4)
    );
    // The last two defeats on the same tick leave the fourth sovereign.
    let mut s = g.snapshot();
    for p in &mut s.state.players[1..3] {
        p.capital = None;
        p.collapse = CommandCollapseState::Collapsing { ticks_remaining: 1 };
    }
    let mut g = GameSession::from_snapshot(s);
    g.advance_tick();
    assert_eq!(g.victory_path(), Some("conquest"));
    for viewer in 1..=4 {
        let out = frame(&g, viewer).r#match.outcome.unwrap();
        assert_eq!(out.winner_id, PlayerId(4));
        assert_eq!(
            out.worlds.iter().map(|s| s.worlds).collect::<Vec<_>>(),
            [0, 0, 0, 1]
        );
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
            assert_eq!(a.state_hash(), b.state_hash());
            assert_eq!(a.replay_log(), b.replay_log());
        }
    }
}
