//! Two equal starting districts and a shared, faster-moving inner system.
use super::*;
use solar::Settlement;
use starforge_core::{config::SingularSite, orbit::Orbit};

// Co-orbitals keep their separation forever. Jitter one angle per sector, then
// shuffle the assignment so corresponding worlds on different rings do not line up.
fn spread_ring(bodies: &mut [StartingLocation], rng: &mut SeededRng) {
    let width = 360_000 / bodies.len() as u32;
    let rotation = (rng.next_u64() % 360_000) as u32;
    let mut angles: Vec<_> = (0..bodies.len() as u32)
        .map(|i| (rotation + width * i + (rng.next_u64() % u64::from(width / 2)) as u32) % 360_000)
        .collect();
    rng.shuffle(&mut angles);
    for (body, angle) in bodies.iter_mut().zip(angles) {
        body.orbit.as_mut().unwrap().phase_mdeg = angle;
    }
}

pub(super) fn generate(
    ruleset: &RulesetDocument,
    scenario: &ScenarioDocument,
    skirmish: &starforge_core::config::SkirmishConfig,
) -> Result<Vec<StartingLocation>, ContentError> {
    use LocationKind::*;
    let world = &ruleset.world;
    if (3..=4).contains(&scenario.players.len()) {
        return districts(ruleset, scenario, skirmish);
    }
    let (first, second) = match scenario.players.as_slice() {
        [first] => (first, None),
        [first, second] => (first, Some(second)),
        _ => {
            return Err(ContentError::Validation(
                "Choose one to four players.".into(),
            ));
        }
    };
    let (minimum, maximum) = if ruleset.balance.is_full_match() {
        (18, 22)
    } else {
        (16, 20)
    };
    if !ruleset.balance.spatial
        || world.body_count_min < minimum
        || world.body_count_max > maximum
        || world.body_count_min > world.body_count_max
        || second.is_some_and(|p| first.id == p.id)
    {
        let seats = if second.is_some() {
            "two distinct players"
        } else {
            "one player"
        };
        return Err(ContentError::Validation(format!(
            "This match needs {seats} and {minimum}–{maximum} orbiting bodies."
        )));
    }
    let bots = &skirmish.bot_players;
    if (second.is_none() && !bots.is_empty())
        || bots
            .iter()
            .any(|id| !scenario.players.iter().any(|p| p.id == *id))
        || bots.iter().collect::<std::collections::BTreeSet<_>>().len() != bots.len()
    {
        return Err(ContentError::Validation(
            "Each bot must occupy a different player slot".into(),
        ));
    }
    let mut rng = SeededRng::new(scenario.seed.0);
    let count = rng.roll_inclusive_u8(world.body_count_min, world.body_count_max);
    let mut phases = SeededRng::new(rng.next_u64());
    let mut orbit = |radius| Orbit {
        radius,
        parent: None,
        phase_mdeg: (phases.next_u64() % 360_000) as u32,
        period_ticks: 480 + radius * radius / 56,
    };

    let mut bodies = Vec::with_capacity(count.into());
    // Keep home IDs 1 and 2. Match starting terrain and orbital radii for both seats.
    for (side, player) in [Some(first), second].into_iter().enumerate() {
        bodies.push(solar::spatial_body(
            world,
            &mut rng,
            side as u32 + 1,
            HabitablePlanet,
            if player.is_some() { "Prime" } else { "Antares" },
            orbit(760),
            Settlement::Home(player),
        ));
    }
    spread_ring(&mut bodies, &mut rng);
    for (side, names) in [["Spark", "Flint"], ["Ember", "Chert"]]
        .into_iter()
        .enumerate()
    {
        let moon = Orbit {
            parent: Some(side as u32 + 1),
            period_ticks: 540,
            ..orbit(48)
        };
        for (kind, name, orbit) in [(Moon, names[0], moon), (BarrenWorld, names[1], orbit(680))] {
            let mut body = solar::spatial_body(
                world,
                &mut rng,
                bodies.len() as u32 + 1,
                kind,
                name,
                orbit,
                Settlement::Neutral,
            );
            if body.kind == Moon {
                body.energy_potential = EnergyPotential::High;
                body.resource_richness = ResourceRichness::Sparse;
            } else {
                body.energy_potential = EnergyPotential::Low;
                body.resource_richness = ResourceRichness::Rich;
                body.build_capacity = BuildCapacity::Standard;
            }
            bodies.push(body);
        }
    }

    // The two barren neighbours share a period, so a close conjunction would last forever.
    let first_phase = bodies[3].orbit.unwrap().phase_mdeg;
    let second_orbit = bodies[5].orbit.as_mut().unwrap();
    let gap = first_phase.abs_diff(second_orbit.phase_mdeg);
    if gap.min(360_000 - gap) < 10_000 {
        second_orbit.phase_mdeg = (second_orbit.phase_mdeg + 180_000) % 360_000;
    }

    if ruleset.balance.friction.is_some() {
        for (a, b) in [(2, 4), (3, 5)] {
            bodies[b].orbital_slots = bodies[a].orbital_slots;
            bodies[b].build_capacity = bodies[a].build_capacity.clone();
        }
    }

    let middle = [
        (GasGiant, "Orison"),
        (AsteroidCluster, "Amber Belt"),
        (IceWorld, "Rime"),
        (VolcanicWorld, "Cinder"),
        (HabitablePlanet, "Dawn"),
        (GasGiant, "Tempest"),
        (AsteroidCluster, "Silver Belt"),
        (IceWorld, "Frost"),
        (VolcanicWorld, "Scoria"),
        (BarrenWorld, "Slate"),
        (HabitablePlanet, "Eos"),
        (BarrenWorld, "Shale"),
        (IceWorld, "Nix"),
        (BarrenWorld, "Basalt"),
        (GasGiant, "Cirrus"),
        (AsteroidCluster, "Quartz Belt"),
    ];
    for (i, (kind, name)) in middle
        .into_iter()
        .take(usize::from(count) - bodies.len())
        .enumerate()
    {
        let orbit = orbit(75 + 30 * i as u32);
        bodies.push(solar::spatial_body(
            world,
            &mut rng,
            bodies.len() as u32 + 1,
            kind,
            name,
            orbit,
            Settlement::Neutral,
        ));
    }

    let belts: Vec<_> = (6..bodies.len())
        .filter(|&i| bodies[i].kind == AsteroidCluster)
        .collect();
    if ruleset.balance.mind.is_some() {
        for gas in bodies.iter_mut().filter(|b| b.kind == GasGiant) {
            gas.energy_potential = EnergyPotential::High;
        }
        for &belt in &belts {
            bodies[belt].resource_richness = ResourceRichness::Rich;
        }
    }
    let vein = roll_from_slice(&mut rng, &belts);
    bodies[vein].site = Some(SingularSite::DeepVein);
    let mut arrays: Vec<_> = (6..bodies.len())
        .filter(|&i| matches!(bodies[i].kind, IceWorld | HabitablePlanet))
        .collect();
    rng.shuffle(&mut arrays);
    let array = &mut bodies[arrays[0]];
    array.site = Some(SingularSite::DormantArray);
    array.hostile_remnant = Some(roll_hostile_remnant(&mut rng, &array.kind));
    array.starting_infrastructure.push(InfrastructureSeed {
        tier: 3,
        ..infrastructure_seed(InfrastructureKind::Datacenter)
    });
    let volcanoes: Vec<_> = (6..bodies.len())
        .filter(|&i| bodies[i].kind == VolcanicWorld)
        .collect();
    let furnace = roll_from_slice(&mut rng, &volcanoes);
    bodies[furnace].site = Some(SingularSite::TidalFurnace);
    Ok(bodies)
}

/// Match terrain around each orbital ring, with three unique prizes close to the star.
fn districts(
    rules: &RulesetDocument,
    scenario: &ScenarioDocument,
    config: &starforge_core::config::SkirmishConfig,
) -> Result<Vec<StartingLocation>, ContentError> {
    use LocationKind::*;
    let seats = &scenario.players;
    let ids: std::collections::BTreeSet<_> = seats.iter().map(|p| p.id).collect();
    if ids.len() != seats.len()
        || !rules.balance.spatial
        || config.bot_players.iter().any(|p| !ids.contains(p))
        || config
            .bot_players
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len()
            != config.bot_players.len()
    {
        return Err(ContentError::Validation(
            "Each seat needs a distinct player in a spatial match.".into(),
        ));
    }
    let mut rng = SeededRng::new(scenario.seed.0);
    let mut phases = SeededRng::new(rng.next_u64());
    let mut orbit = |radius| Orbit {
        radius,
        parent: None,
        phase_mdeg: (phases.next_u64() % 360_000) as u32,
        period_ticks: 480 + radius * radius / 56,
    };
    // Body IDs describe sectors. Seat order must not break scouting and attack ties.
    let mut occupants: Vec<_> = seats.iter().collect();
    rng.shuffle(&mut occupants);
    let mut bodies = Vec::new();
    for (sector, seat) in occupants.iter().enumerate() {
        bodies.push(solar::spatial_body(
            &rules.world,
            &mut rng,
            sector as u32 + 1,
            HabitablePlanet,
            "Prime",
            orbit(760),
            Settlement::Home(Some(seat)),
        ));
    }
    spread_ring(&mut bodies, &mut rng);
    for (kind, name, radius) in [
        (Moon, "Spark", 48),
        (BarrenWorld, "Flint", 680),
        (GasGiant, "Cirrus", 525),
        (AsteroidCluster, "Amber Belt", 420),
        (IceWorld, "Frost", 350),
        (VolcanicWorld, "Cinder", 260),
        (HabitablePlanet, "Dawn", 200),
    ] {
        if kind == HabitablePlanet && !rules.balance.is_full_match() {
            continue;
        }
        let mut prototype = solar::spatial_body(
            &rules.world,
            &mut rng,
            0,
            kind,
            name,
            orbit(radius),
            Settlement::Neutral,
        );
        match prototype.kind {
            Moon => {
                prototype.energy_potential = EnergyPotential::High;
                prototype.resource_richness = ResourceRichness::Sparse;
                prototype.orbital_slots = 3;
            }
            BarrenWorld => {
                prototype.energy_potential = EnergyPotential::Low;
                prototype.resource_richness = ResourceRichness::Rich;
                prototype.build_capacity = BuildCapacity::Standard;
            }
            GasGiant => prototype.energy_potential = EnergyPotential::High,
            AsteroidCluster => prototype.resource_richness = ResourceRichness::Rich,
            _ => {}
        }
        let first = bodies.len();
        for sector in 0..seats.len() {
            let mut b = prototype.clone();
            b.location_id = bodies.len() as u32 + 1;
            b.name = format!("{name} {}", sector + 1);
            b.orbit = Some(if b.kind == Moon {
                Orbit {
                    parent: Some(sector as u32 + 1),
                    period_ticks: 540u32.div_ceil(rules.world.orbit_speed_multiplier.get()),
                    ..orbit(radius)
                }
            } else {
                let o = orbit(radius);
                Orbit {
                    period_ticks: o
                        .period_ticks
                        .div_ceil(rules.world.orbit_speed_multiplier.get()),
                    ..o
                }
            });
            bodies.push(b);
        }
        spread_ring(&mut bodies[first..], &mut rng);
    }
    for (kind, name, site, radius) in [
        (IceWorld, "Orison", SingularSite::DormantArray, 60),
        (AsteroidCluster, "Silver Belt", SingularSite::DeepVein, 85),
        (VolcanicWorld, "Ember", SingularSite::TidalFurnace, 110),
    ] {
        let mut b = solar::spatial_body(
            &rules.world,
            &mut rng,
            bodies.len() as u32 + 1,
            kind,
            name,
            orbit(radius),
            Settlement::Neutral,
        );
        b.site = Some(site);
        if site == SingularSite::DormantArray {
            b.hostile_remnant = Some(roll_hostile_remnant(&mut rng, &b.kind));
            b.starting_infrastructure.push(InfrastructureSeed {
                tier: 3,
                ..infrastructure_seed(InfrastructureKind::Datacenter)
            });
        }
        bodies.push(b);
    }
    Ok(bodies)
}
