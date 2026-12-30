//! Compare opening routes in the same moving system the players will see.
//! Each sample is an independent, uncontested expedition from the homeworld,
//! with no upgrades, and the next order sent as soon as its prerequisite lands.
use starforge_core::{
    BalanceConfig, BuildCapacity, EnergyPotential, LocationKind, PlayerId, RelayStatus,
    ResourceRichness, StartingLocation, TerritoryState, TransitKind,
    config::{MapParity, ParityCheck, SingularSite, SystemLayout},
    flight::{Motion, motion},
    orbit::{distance, position},
};

pub(super) const WINDOW: u32 = 240;
// Even adjacent launch ticks can fall on opposite sides of a travel-time
// rounding boundary. Check every legal departure in the opening.
const STEP: u32 = 1;

/// Check a generated system before committing it. Solo uses both starts of its
/// underlying duel, including the vacant home. No target IDs enter the report.
pub(super) fn assess(
    balance: &BalanceConfig,
    bodies: &[StartingLocation],
    seats: &[PlayerId],
    axes: crate::skirmish::Axes,
) -> MapParity {
    let mut report = MapParity {
        star: Some(axes.star),
        layout: SystemLayout::Axes {
            spacing: axes.spacing,
            planet_focus: axes.planet_focus,
            orbit_speed_percent: axes.orbit_speed_percent,
        },
        attempts: 1,
        fallback: false,
        passed: false,
        home_moons: axes.home_moons,
        window_ticks: WINDOW,
        sample_step: STEP,
        matched_starts: false,
        checks: vec![],
    };
    if affordable(balance)
        && bodies.iter().all(|b| {
            b.orbit.is_some_and(|o| match b.kind {
                LocationKind::HabitablePlanet => axes.in_habitable_zone(o.radius),
                LocationKind::IceWorld => o.radius > axes.star.habitable_outer,
                _ => true,
            })
        })
        && valid_sites(bodies)
        && let Some(homes) = starts(bodies, seats)
        && matched_kits(bodies, &homes) == Some(axes.home_moons)
        && let Some(checks) = measure(balance, bodies, &homes)
    {
        report.matched_starts = true;
        report.passed = checks.iter().all(|c| {
            c.max_gap <= c.gap_limit
                && c.time_limit
                    .is_none_or(|limit| c.seat_ticks.iter().all(|&t| t <= limit))
        });
        report.checks = checks;
    }
    report
}

/// Start both expeditions without relying on future extraction or loot.
fn affordable(balance: &BalanceConfig) -> bool {
    let mut stores = balance.starting_home_stockpiles();
    for kind in [LocationKind::Moon, LocationKind::BarrenWorld] {
        for order in [TransitKind::Survey, TransitKind::Claim] {
            let mut cost = balance.expedition_cost_at(&order, &kind);
            stores.spend_partial(&mut cost);
            if !cost.is_zero() {
                return false;
            }
        }
    }
    true
}

fn valid_sites(bodies: &[StartingLocation]) -> bool {
    use SingularSite::*;
    [DeepVein, DormantArray, TidalFurnace]
        .into_iter()
        .all(|site| {
            let mut candidates = bodies.iter().filter(|b| b.site == Some(site));
            candidates.next().is_some_and(|b| {
                b.hostile_remnant.is_some() == (site == DormantArray)
                    && match site {
                        DeepVein => b.kind == LocationKind::AsteroidCluster,
                        DormantArray => b.kind == LocationKind::VolcanicWorld,
                        TidalFurnace => b.kind == LocationKind::VolcanicWorld,
                    }
            }) && candidates.next().is_none()
        })
}

fn starts<'a>(
    bodies: &'a [StartingLocation],
    seats: &[PlayerId],
) -> Option<Vec<&'a StartingLocation>> {
    if !(1..=4).contains(&seats.len())
        || bodies.iter().enumerate().any(|(i, b)| {
            b.location_id as usize != i + 1 || b.orbit.is_none_or(|o| o.period_ticks == 0)
        })
    {
        return None;
    }
    let mut homes = Vec::new();
    for &seat in seats {
        let home = bodies.iter().find(|b| b.homeworld_of == Some(seat))?;
        if home.controller != Some(seat)
            || home.territory != TerritoryState::Owned
            || home.relay_status != RelayStatus::Connected
        {
            return None;
        }
        homes.push(home);
    }
    if seats.len() == 1 {
        let radius = homes[0].orbit?.radius;
        let vacant = bodies.iter().find(|b| {
            b.kind == LocationKind::HabitablePlanet
                && b.orbit
                    .is_some_and(|o| o.radius == radius && o.parent.is_none())
                && b.territory == TerritoryState::Neutral
                && b.controller.is_none()
        })?;
        homes.push(vacant);
    }
    Some(homes)
}

// Phase and names may differ. Match productive terrain, capacities and timing.
fn terrain(
    b: &StartingLocation,
) -> (
    &ResourceRichness,
    &EnergyPotential,
    &BuildCapacity,
    u8,
    u32,
    u32,
) {
    let orbit = b.orbit.expect("starts checked every orbit");
    (
        &b.resource_richness,
        &b.energy_potential,
        &b.build_capacity,
        b.orbital_slots,
        orbit.radius,
        orbit.period_ticks,
    )
}

fn safe(b: &StartingLocation) -> bool {
    !b.has_environmental_hazard && b.hostile_remnant.is_none() && b.site.is_none()
}

fn matched_kits(bodies: &[StartingLocation], homes: &[&StartingLocation]) -> Option<u8> {
    let first = homes[0];
    let mut moons = None;
    for &home in homes {
        if !safe(home)
            || home.kind != LocationKind::HabitablePlanet
            || home.orbit?.parent.is_some()
            || terrain(home) != terrain(first)
            || (home.homeworld_of.is_some()
                && home.starting_infrastructure != first.starting_infrastructure)
        {
            return None;
        }
        let mut satellites = Vec::new();
        for moon in bodies
            .iter()
            .filter(|b| b.orbit.is_some_and(|o| o.parent == Some(home.location_id)))
        {
            if !safe(moon)
                || moon.kind != LocationKind::Moon
                || moon.territory != TerritoryState::Neutral
                || moon.controller.is_some()
                || !moon.starting_infrastructure.is_empty()
            {
                return None;
            }
            satellites.push(terrain(moon));
        }
        satellites.sort_unstable();
        if !satellites.iter().any(|m| *m.1 == EnergyPotential::High)
            || moons
                .as_ref()
                .is_some_and(|reference| *reference != satellites)
        {
            return None;
        }
        moons = Some(satellites);
    }
    let rocks: Vec<_> = bodies.iter().filter(|b| rich_barren(b)).collect();
    if rocks.len() != homes.len() || rocks.iter().any(|rock| terrain(rock) != terrain(rocks[0])) {
        return None;
    }
    u8::try_from(moons?.len()).ok()
}

fn rich_barren(b: &StartingLocation) -> bool {
    b.kind == LocationKind::BarrenWorld
        && b.resource_richness == ResourceRichness::Rich
        && safe(b)
        && b.territory == TerritoryState::Neutral
        && b.controller.is_none()
        && b.starting_infrastructure.is_empty()
}

// Every seat and candidate samples the same orbits hundreds of times. Cache
// the opening plus the common flight horizon. Longer trips still solve normally.
struct OpeningOrbits<'a> {
    bodies: &'a [StartingLocation],
    samples: Vec<Vec<Motion>>,
}
impl<'a> OpeningOrbits<'a> {
    fn new(bodies: &'a [StartingLocation]) -> Option<Self> {
        let mut paths = Self {
            bodies,
            samples: vec![],
        };
        for b in bodies {
            let track = (0..=u64::from(WINDOW) + 192)
                .map(|t| paths.at(b.location_id, t))
                .collect::<Option<Vec<_>>>()?;
            paths.samples.push(track);
        }
        Some(paths)
    }
    fn at(&self, id: u32, t: u64) -> Option<Motion> {
        let i = id.checked_sub(1)? as usize;
        self.samples
            .get(i)
            .and_then(|track| track.get(t as usize))
            .copied()
            .or_else(|| {
                motion(id, t, self.bodies.len(), |n| {
                    self.bodies.get(n.checked_sub(1)? as usize)?.orbit
                })
            })
    }
}

fn elapsed(
    balance: &BalanceConfig,
    paths: &OpeningOrbits,
    home: &StartingLocation,
    target: &StartingLocation,
    launch: u32,
) -> Option<u32> {
    let bodies = paths.bodies;
    let flight = |kind, elapsed: u32| {
        let tick = u64::from(launch) + u64::from(elapsed);
        let orbit = |i: u32| bodies.get(i.checked_sub(1)? as usize)?.orbit;
        let dt = if let Some(drive) = balance.travel.drive(&kind, 0) {
            drive.ticks(paths.at(home.location_id, tick)?, |d| {
                paths.at(target.location_id, tick + u64::from(d))
            })?
        } else {
            let pos = |id| position(id, tick, bodies.len(), orbit);
            balance.auxiliary_ticks(
                distance(pos(home.location_id)?, pos(target.location_id)?),
                &kind,
            )
        };
        elapsed.checked_add(dt)
    };
    let mut t = flight(TransitKind::Survey, 0)?;
    if target.hostile_remnant.is_some() {
        if !balance.allow_pacification {
            return None;
        }
        t = flight(TransitKind::Pacification, t)?;
    }
    flight(TransitKind::Claim, t)
}

// A moon and the safe rich barren are the first two expansions. Allow at most
// roughly one probe flight of variation there. Central prizes are contested;
// their wider tolerance is the cost of one complete home moon expedition.
const METRICS: [(&str, u32, Option<u32>); 8] = [
    ("moon", 1, Some(30)),
    ("rich_barren", 8, Some(45)),
    ("open_world", 8, None),
    ("volatiles", 25, None),
    ("rare", 25, None),
    ("deep_vein", 25, None),
    ("dormant_array", 25, None),
    ("tidal_furnace", 25, None),
];

fn measure(
    balance: &BalanceConfig,
    bodies: &[StartingLocation],
    homes: &[&StartingLocation],
) -> Option<Vec<ParityCheck>> {
    let paths = OpeningOrbits::new(bodies)?;
    let mut checks = METRICS.map(|(name, gap_limit, time_limit)| ParityCheck {
        metric: name.into(),
        gap_limit,
        time_limit,
        seat_ticks: vec![0; homes.len()],
        max_gap: 0,
    });
    for launch in (0..=WINDOW).step_by(STEP as usize) {
        let mut chosen = [0; 4];
        let mut samples = [[u32::MAX; METRICS.len()]; 4];
        for (i, &home) in homes.iter().enumerate() {
            let [
                moon,
                rock,
                open_world,
                volatiles,
                rare,
                vein,
                array,
                furnace,
            ] = &mut samples[i];
            *moon = 0;
            for b in bodies {
                if b.territory != TerritoryState::Neutral
                    || b.controller.is_some()
                    || homes.iter().any(|h| h.location_id == b.location_id)
                {
                    continue;
                }
                if b.kind == LocationKind::Moon {
                    if b.orbit?.parent == Some(home.location_id) {
                        // All sibling moons should be accessible, not only the closest.
                        *moon = (*moon).max(elapsed(balance, &paths, home, b, launch)?);
                    }
                    continue;
                }
                let t = elapsed(balance, &paths, home, b, launch)?;
                match b.site {
                    Some(SingularSite::DeepVein) => *vein = t,
                    Some(SingularSite::DormantArray) => *array = t,
                    Some(SingularSite::TidalFurnace) => *furnace = t,
                    None => {}
                }
                if b.hostile_remnant.is_some() {
                    continue;
                }
                *open_world = (*open_world).min(t);
                // Non-home high-yield roles from mining::Deposits::generate.
                match b.kind {
                    LocationKind::GasGiant | LocationKind::IceWorld => {
                        *volatiles = (*volatiles).min(t)
                    }
                    LocationKind::AsteroidCluster | LocationKind::VolcanicWorld => {
                        *rare = (*rare).min(t)
                    }
                    LocationKind::BarrenWorld if rich_barren(b) && t < *rock => {
                        *rock = t;
                        chosen[i] = b.location_id;
                    }
                    _ => {}
                }
            }
            // Otherwise two equally short routes might be competing for the same world.
            if chosen[..i].contains(&chosen[i]) {
                return None;
            }
        }
        for (j, check) in checks.iter_mut().enumerate() {
            let (mut best, mut worst) = (u32::MAX, 0);
            for (i, peak) in check.seat_ticks.iter_mut().enumerate() {
                let ticks = samples[i][j];
                if ticks == u32::MAX {
                    return None;
                }
                *peak = (*peak).max(ticks);
                best = best.min(ticks);
                worst = worst.max(ticks);
            }
            check.max_gap = check.max_gap.max(worst - best);
        }
    }
    Some(checks.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        CompiledScenario, compile_scenario_bundle, configure_seats, parse_ruleset_document,
        parse_scenario_document,
    };
    use starforge_core::{GameSession, SessionId, frame::Command};

    fn duel() -> CompiledScenario {
        let mut rules =
            parse_ruleset_document(include_str!("../../../content/ruleset.full.yaml")).unwrap();
        let mut scenario =
            parse_scenario_document(include_str!("../../../scenarios/full.yaml")).unwrap();
        configure_seats(&mut rules, &mut scenario, &[None, None]).unwrap();
        compile_scenario_bundle(&rules, &scenario).unwrap()
    }

    fn settings(scenario: &starforge_core::ScenarioConfig) -> crate::skirmish::Axes {
        let report = scenario.parity.as_ref().unwrap();
        let SystemLayout::Axes {
            spacing,
            planet_focus,
            orbit_speed_percent,
        } = report.layout
        else {
            panic!("expected a fresh system")
        };
        crate::skirmish::Axes {
            star: report.star.unwrap(),
            spacing,
            planet_focus,
            orbit_speed_percent,
            home_moons: report.home_moons,
        }
    }

    #[test]
    fn guarded_site_matches_actual_survey_pacification_and_claim() {
        let bundle = duel();
        let scenario = &bundle.scenario_config;
        let target = scenario
            .starting_locations
            .iter()
            .find(|b| b.site == Some(SingularSite::DormantArray))
            .unwrap()
            .location_id;
        let check = scenario
            .parity
            .as_ref()
            .unwrap()
            .checks
            .iter()
            .find(|m| m.metric == "dormant_array")
            .unwrap();
        let mut peaks = [0; 2];
        let mut gap = 0;
        for launch in (0..=WINDOW).step_by(STEP as usize) {
            let mut times = [0; 2];
            for (i, &seat) in scenario.player_ids.iter().enumerate() {
                let mut game =
                    GameSession::new(SessionId(1), bundle.game_config.clone(), scenario.clone());
                game.advance_ticks(launch);
                for order in [
                    Command::Survey { target },
                    Command::Pacify { target },
                    Command::Claim { target },
                ] {
                    game.issue_frame_command(seat, order).unwrap();
                    let eta = game.state().transits[0].eta_tick.0;
                    game.advance_ticks((eta - game.current_tick().0) as u32);
                }
                assert_eq!(
                    game.state().locations[target as usize - 1].controller,
                    Some(seat)
                );
                times[i] = game.current_tick().0 as u32 - launch;
                peaks[i] = peaks[i].max(times[i]);
            }
            gap = gap.max(times[0].abs_diff(times[1]));
        }
        assert_eq!(check.seat_ticks, peaks);
        assert_eq!(check.max_gap, gap);
    }

    #[test]
    fn equal_radius_and_similar_opening_times_can_mask_later_inequality() {
        let mut bundle = duel();
        let balance = &bundle.game_config.balance;
        let scenario = &mut bundle.scenario_config;
        let axes = settings(scenario);
        let bodies = &mut scenario.starting_locations;
        // Each barren initially lies 14 degrees from its own home. One is
        // catching up to its home, while the other is pulling further ahead.
        for (i, phase) in [(0, 0), (1, 180_000), (3, 14_000), (5, 166_000)] {
            bodies[i].orbit.as_mut().unwrap().phase_mdeg = phase;
        }
        let paths = OpeningOrbits::new(bodies).unwrap();
        let first = elapsed(balance, &paths, &bodies[0], &bodies[3], 0).unwrap();
        let second = elapsed(balance, &paths, &bodies[1], &bodies[5], 0).unwrap();
        assert!(first.abs_diff(second) <= 1);
        let report = assess(balance, bodies, &scenario.player_ids, axes);
        assert!(!report.passed);
        let check = report
            .checks
            .iter()
            .find(|c| c.metric == "rich_barren")
            .unwrap();
        assert!(check.max_gap > check.gap_limit);
        assert!(check.seat_ticks.iter().all(|&t| t <= 45));
        // Identically slow routes are also unacceptable.
        bodies[3].orbit.as_mut().unwrap().phase_mdeg = 45_000;
        bodies[5].orbit.as_mut().unwrap().phase_mdeg = 225_000;
        let report = assess(balance, bodies, &scenario.player_ids, axes);
        assert!(!report.passed);
        let check = report
            .checks
            .iter()
            .find(|c| c.metric == "rich_barren")
            .unwrap();
        assert_eq!(check.max_gap, 0);
        assert!(check.seat_ticks.iter().all(|&t| t > 45));
    }

    #[test]
    fn opening_budget_must_cover_both_discounted_claims_and_both_surveys() {
        let bundle = duel();
        let mut balance = bundle.game_config.balance;
        let mut cost = starforge_core::ResourceStockpiles::default();
        for kind in [LocationKind::Moon, LocationKind::BarrenWorld] {
            cost.add_assign(&balance.survey_cost);
            cost.add_assign(&balance.expedition_cost_at(&TransitKind::Claim, &kind));
        }
        let scenario = bundle.scenario_config;
        balance.home_stockpiles = Some(cost);
        let check = |rules: &BalanceConfig| {
            assess(
                rules,
                &scenario.starting_locations,
                &scenario.player_ids,
                settings(&scenario),
            )
            .passed
        };
        assert!(check(&balance));
        balance.home_stockpiles.as_mut().unwrap().volatiles -= 1;
        assert!(!check(&balance));
    }

    #[test]
    fn missing_resources_unsafe_expansions_and_unequal_kits_fail_closed() {
        let bundle = duel();
        let scenario = &bundle.scenario_config;
        let reject = |mutate: fn(&mut [StartingLocation])| {
            let mut bodies = scenario.starting_locations.clone();
            mutate(&mut bodies);
            let report = assess(
                &bundle.game_config.balance,
                &bodies,
                &scenario.player_ids,
                settings(scenario),
            );
            assert!(!report.passed);
        };
        reject(|b| b[1].starting_infrastructure.clear());
        reject(|b| b[2].orbital_slots += 1);
        reject(|b| b[3].has_environmental_hazard = true);
        reject(|b| b[5].resource_richness = ResourceRichness::Moderate);
        reject(|b| {
            for home in &mut b[..2] {
                home.orbit.as_mut().unwrap().radius = 100;
            }
        });
        reject(|b| {
            let ice = b
                .iter_mut()
                .find(|b| b.kind == LocationKind::IceWorld)
                .unwrap();
            ice.orbit.as_mut().unwrap().radius = 150;
        });
        reject(|b| b.iter_mut().for_each(|l| l.hostile_remnant = None));
        reject(|b| {
            let extra = b
                .iter_mut()
                .find(|l| l.kind == LocationKind::GasGiant)
                .unwrap();
            extra.kind = LocationKind::AsteroidCluster;
            extra.site = Some(SingularSite::DeepVein);
        });
        reject(|b| {
            for body in b {
                if matches!(body.kind, LocationKind::GasGiant | LocationKind::IceWorld) {
                    body.kind = LocationKind::HabitablePlanet;
                }
            }
        });
        reject(|b| {
            for body in b {
                if body.site == Some(SingularSite::TidalFurnace) {
                    body.site = None;
                }
            }
        });
    }
}
