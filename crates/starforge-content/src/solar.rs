use super::*;
use starforge_core::orbit::{Orbit, distance, position};

/// Disjoint radial bands keep the planets clear even at conjunction. The
/// satellite envelopes also fit inside their parent's band at every phase.
fn layout() -> [(LocationKind, Option<u32>, u32, &'static str); 14] {
    use LocationKind::*;
    [
        (HabitablePlanet, None, 360, "Helios"),
        (VolcanicWorld, None, 90, "Cinder"),
        (BarrenWorld, None, 195, "Flint"),
        (Moon, Some(1), 48, "Lumen"),
        (HabitablePlanet, None, 500, "Dawn"),
        (AsteroidCluster, None, 610, "Amber Belt"),
        (AsteroidCluster, None, 680, "Silver Belt"),
        (GasGiant, None, 825, "Orison"),
        (Moon, Some(8), 45, "Echo"),
        (IceWorld, None, 1010, "Rime"),
        (Moon, Some(10), 48, "Frost"),
        (Moon, Some(3), 36, "Shard"),
        (Moon, Some(5), 38, "Morrow"),
        (Moon, Some(8), 94, "Vesper"),
    ]
}

pub(super) fn generate(
    world: &WorldGenerationDocument,
    scenario: &ScenarioDocument,
) -> Result<Vec<StartingLocation>, ContentError> {
    if scenario.players.len() != 1
        || world.body_count_min < 12
        || usize::from(world.body_count_max) > layout().len()
    {
        return Err(ContentError::Validation(
            "Solar generation supports one homeworld and 12–14 bodies".into(),
        ));
    }
    let player = &scenario.players[0];
    let mut rng = SeededRng::new(scenario.seed.0);
    let count = usize::from(rng.roll_inclusive_u8(world.body_count_min, world.body_count_max));
    let phase = (rng.next_u64() % 360_000) as u32;
    let mut bodies = Vec::with_capacity(count);
    for (i, (kind, parent, radius, name)) in layout().into_iter().take(count).enumerate() {
        let home = i == 0;
        let phase_mdeg = match i {
            0 => phase,
            2 | 4 => (phase + 340_000 + (rng.next_u64() % 40_000) as u32) % 360_000,
            _ => (rng.next_u64() % 360_000) as u32,
        };
        let period_ticks = if parent.is_some() {
            180 + radius * 5
        } else {
            480 + radius * radius / 56
        };
        bodies.push(spatial_body(
            world,
            &mut rng,
            i as u32 + 1,
            kind,
            name,
            Orbit {
                parent,
                radius,
                phase_mdeg,
                period_ticks,
            },
            if home {
                Settlement::Home(Some(player))
            } else {
                Settlement::Neutral
            },
        ));
    }
    let pos = |i: usize| {
        position(bodies[i].location_id, 0, count, |id| {
            bodies.get(id as usize - 1)?.orbit
        })
        .expect("layout uses existing parents")
    };
    let mut candidates = (1..count).collect::<Vec<_>>();
    candidates.sort_by_key(|&i| distance(pos(i), pos(0)));
    bodies[candidates[0]].energy_potential = EnergyPotential::High;
    bodies[candidates[1]].resource_richness = ResourceRichness::Rich;
    let outer = &mut candidates[3..];
    rng.shuffle(outer);
    let remnants = rng.roll_inclusive_u8(
        world.hostile_remnant_worlds_min,
        world.hostile_remnant_worlds_max,
    );
    for &i in outer.iter().take(remnants.into()) {
        bodies[i].hostile_remnant = Some(roll_hostile_remnant(&mut rng, &bodies[i].kind));
    }
    rng.shuffle(outer);
    let hazards = rng.roll_inclusive_u8(world.hazardous_worlds_min, world.hazardous_worlds_max);
    for &i in outer.iter().take(hazards.into()) {
        bodies[i].has_environmental_hazard = true;
    }
    Ok(bodies)
}

/// A vacant home site uses the same terrain and random draws as an occupied one.
pub(super) enum Settlement<'a> {
    Neutral,
    Home(Option<&'a PlayerSlotDocument>),
}

pub(super) fn spatial_body(
    world: &WorldGenerationDocument,
    rng: &mut SeededRng,
    id: u32,
    kind: LocationKind,
    name: &str,
    orbit: Orbit,
    settlement: Settlement<'_>,
) -> StartingLocation {
    let home = matches!(settlement, Settlement::Home(_));
    let player = match settlement {
        Settlement::Home(player) => player,
        Settlement::Neutral => None,
    };
    let attributes = roll_world_attributes(rng, &kind);
    StartingLocation {
        site: None,
        location_id: id,
        orbit: Some(orbit),
        name: player
            .and_then(|p| p.homeworld_name.as_deref())
            .unwrap_or(name)
            .to_owned(),
        kind,
        resource_richness: if home {
            ResourceRichness::Moderate
        } else {
            attributes.resource_richness
        },
        energy_potential: if home {
            EnergyPotential::Moderate
        } else {
            attributes.energy_potential
        },
        build_capacity: if home {
            BuildCapacity::Standard
        } else {
            attributes.build_capacity
        },
        strategic_position: roll_strategic_position(rng, home),
        territory: if player.is_some() {
            TerritoryState::Owned
        } else {
            TerritoryState::Neutral
        },
        controller: player.map(|p| p.id),
        homeworld_of: player.map(|p| p.id),
        relay_status: if player.is_some() {
            RelayStatus::Connected
        } else {
            RelayStatus::Disconnected
        },
        orbital_slots: if home {
            world.homeworld_orbital_slots
        } else {
            rng.roll_inclusive_u8(
                world.neutral_orbital_slots_min,
                world.neutral_orbital_slots_max,
            )
        },
        has_environmental_hazard: false,
        hostile_remnant: None,
        starting_infrastructure: if player.is_some() {
            [
                InfrastructureKind::CommandNexus,
                InfrastructureKind::MiningSite,
                InfrastructureKind::EnergyProducer,
                InfrastructureKind::Datacenter,
                InfrastructureKind::RelayUplink,
            ]
            .into_iter()
            .map(infrastructure_seed)
            .collect()
        } else {
            Vec::new()
        },
    }
}
