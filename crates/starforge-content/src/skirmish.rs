//! Two equal starting districts and a shared, faster-moving inner system.
use super::*;
use starforge_core::{config::SingularSite, orbit::Orbit};

pub(super) fn generate(
    ruleset: &RulesetDocument,
    scenario: &ScenarioDocument,
    skirmish: &starforge_core::config::SkirmishConfig,
) -> Result<Vec<StartingLocation>, ContentError> {
    use LocationKind::*;
    let world = &ruleset.world;
    let [first, second] = scenario.players.as_slice() else {
        return Err(ContentError::Validation(
            "A skirmish needs two players".into(),
        ));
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
        || first.id == second.id
    {
        return Err(ContentError::Validation(format!(
            "This match needs two distinct players and {minimum}–{maximum} orbiting bodies."
        )));
    }
    let bots = &skirmish.bot_players;
    if bots.iter().any(|id| *id != first.id && *id != second.id)
        || bots.iter().collect::<std::collections::BTreeSet<_>>().len() != bots.len()
    {
        return Err(ContentError::Validation(
            "Each bot must occupy a different player slot".into(),
        ));
    }
    let mut rng = SeededRng::new(scenario.seed.0);
    let count = rng.roll_inclusive_u8(world.body_count_min, world.body_count_max);
    let phase = (rng.next_u64() % 360_000) as u32;
    let orbit = |radius, angle| Orbit {
        radius,
        parent: None,
        phase_mdeg: (phase + angle) % 360_000,
        period_ticks: 480 + radius * radius / 56,
    };

    let mut bodies = Vec::with_capacity(count.into());
    // Keep home IDs 1 and 2. Mirror the moon and the common-materials neighbour.
    for (side, player) in [first, second].into_iter().enumerate() {
        bodies.push(solar::spatial_body(
            world,
            &mut rng,
            side as u32 + 1,
            HabitablePlanet,
            "Prime",
            orbit(760, side as u32 * 180_000),
            Some(player),
        ));
    }
    for (side, names) in [["Spark", "Flint"], ["Ember", "Chert"]]
        .into_iter()
        .enumerate()
    {
        let angle = side as u32 * 180_000;
        let moon = Orbit {
            parent: Some(side as u32 + 1),
            period_ticks: 540,
            ..orbit(48, angle)
        };
        for (kind, name, orbit) in [
            (Moon, names[0], moon),
            (BarrenWorld, names[1], orbit(680, angle + 5_000)),
        ] {
            let mut body = solar::spatial_body(
                world,
                &mut rng,
                bodies.len() as u32 + 1,
                kind,
                name,
                orbit,
                None,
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

    if ruleset.balance.friction.is_some() {
        for (a, b) in [(2, 4), (3, 5)] {
            bodies[b].orbital_slots = bodies[a].orbital_slots;
            bodies[b].build_capacity = bodies[a].build_capacity.clone();
        }
    }

    // At tick zero, the inner bodies lie within 24 degrees of the homes'
    // perpendicular bisector. Neither side gets a cluster of valuable worlds
    // on its doorstep. Their different orbital periods break this symmetry.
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
        let flank = rng.roll_inclusive_u8(0, 1);
        let angle = 66_000 + u32::from(flank) * 180_000 + (rng.next_u64() % 48_001) as u32;
        let orbit = orbit(75 + 30 * i as u32, angle);
        bodies.push(solar::spatial_body(
            world,
            &mut rng,
            bodies.len() as u32 + 1,
            kind,
            name,
            orbit,
            None,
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
