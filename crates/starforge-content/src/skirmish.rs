//! Seeded competitive systems. Keep a matched outer district at every home,
//! vary the economy and spacing between districts and the contested core.
use super::*;
use solar::Settlement;
use starforge_core::{config::SingularSite, orbit::Orbit};

const TURN: u32 = 360_000;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Shape {
    Compact,
    Frontier,
    AsteroidBelt,
    TwinMoons,
}

impl Shape {
    fn name(self) -> &'static str {
        match self {
            Self::Compact => "compact",
            Self::Frontier => "frontier",
            Self::AsteroidBelt => "asteroid_belt",
            Self::TwinMoons => "twin_moons",
        }
    }

    // Gas giants first, followed by the support rings in placement order.
    // Leave room for up to five extra rings in large custom duel rulesets.
    fn radii(self) -> [u32; 6] {
        match self {
            Self::Compact => [310, 250, 195, 370, 430, 490],
            Self::Frontier => [465, 565, 275, 370, 205, 515],
            Self::AsteroidBelt => [350, 455, 245, 520, 190, 405],
            Self::TwinMoons => [390, 290, 205, 485, 535, 345],
        }
    }
}

fn orbit(radius: u32, phase_mdeg: u32) -> Orbit {
    Orbit {
        radius,
        phase_mdeg,
        period_ticks: 480 + radius * radius / 56,
        parent: None,
    }
}

struct Layout<'a> {
    world: &'a WorldGenerationDocument,
    terrain: SeededRng,
    angles: SeededRng,
    homes: Vec<u32>,
    shape: Shape,
    fallback: bool,
}

impl Layout<'_> {
    fn neutral(&mut self, kind: LocationKind, name: &str, path: Orbit) -> StartingLocation {
        // IDs are assigned once, after assembling all the rings in display order.
        solar::spatial_body(
            self.world,
            &mut self.terrain,
            0,
            kind,
            name,
            path,
            Settlement::Neutral,
        )
    }

    /// One satellite per home. Twin moons are co-orbital with equal periods and
    /// opposite phases, so neither a conjunction nor a crossing is possible.
    fn moons(&mut self, primary: Option<&[StartingLocation]>) -> Vec<StartingLocation> {
        let mut moon = self.neutral(
            LocationKind::Moon,
            "Spark",
            Orbit {
                period_ticks: 540,
                ..orbit(48, 0)
            },
        );
        let names = if primary.is_some() {
            moon.energy_potential = EnergyPotential::Low;
            moon.resource_richness = ResourceRichness::Moderate;
            ["Morrow", "Vesper"]
        } else {
            moon.energy_potential = EnergyPotential::High;
            moon.resource_richness = ResourceRichness::Sparse;
            ["Spark", "Ember"]
        };
        (0..self.homes.len())
            .map(|i| {
                let mut b = moon.clone();
                b.name = Self::ring_name(names, i, self.homes.len());
                let path = b.orbit.as_mut().unwrap();
                path.parent = Some(i as u32 + 1);
                path.phase_mdeg = if let Some(siblings) = primary {
                    (siblings[i].orbit.unwrap().phase_mdeg + TURN / 2) % TURN
                } else {
                    (self.angles.next_u64() % u64::from(TURN)) as u32
                };
                b
            })
            .collect()
    }

    fn ring_name(names: [&str; 2], i: usize, n: usize) -> String {
        if n == 2 {
            names[i].into()
        } else {
            format!("{} {}", names[0], i + 1)
        }
    }

    /// Co-orbitals share terrain and a common offset from their own home.
    /// A little independent jitter leaves room for different launch windows.
    fn ring(&mut self, kind: LocationKind, names: [&str; 2], radius: u32) -> Vec<StartingLocation> {
        let local = kind == LocationKind::BarrenWorld;
        let (radius, offset) = if local {
            // The inner, faster-moving rock catches up during the opening.
            (radius, TURN - 6_000)
        } else {
            (
                radius + u32::from(self.terrain.roll_inclusive_u8(0, 16)),
                (self.angles.next_u64() % u64::from(TURN)) as u32,
            )
        };
        let mut template = self.neutral(kind, names[0], orbit(radius, 0));
        if local {
            template.energy_potential = EnergyPotential::Low;
            template.resource_richness = ResourceRichness::Rich;
            template.build_capacity = BuildCapacity::Standard;
        }
        self.homes
            .iter()
            .enumerate()
            .map(|(i, &home)| {
                let mut b = template.clone();
                b.name = Self::ring_name(names, i, self.homes.len());
                let jitter = if self.fallback {
                    8_000
                } else {
                    (self.angles.next_u64() % 16_001) as u32
                };
                b.orbit.as_mut().unwrap().phase_mdeg =
                    (home + offset + TURN + jitter - 8_000) % TURN;
                b
            })
            .collect()
    }

    fn central(&mut self, kind: LocationKind, name: &str, radius: u32) -> StartingLocation {
        let phase = (self.angles.next_u64() % u64::from(TURN)) as u32;
        self.neutral(kind, name, orbit(radius, phase))
    }

    fn prizes(&mut self, ice_ring: bool) -> [StartingLocation; 3] {
        use LocationKind::*;
        let mut orbits = [76, 106];
        self.terrain.shuffle(&mut orbits);
        let offset = u32::from(self.terrain.roll_inclusive_u8(0, 10));
        let mut vein = self.central(AsteroidCluster, "Amber Belt", orbits[0] + offset);
        vein.site = Some(SingularSite::DeepVein);
        // Pacification requires an extra flight. Keep the Array on the
        // innermost orbit even when it occupies a habitable planet.
        let (kind, name) = if ice_ring && self.terrain.next_u64().is_multiple_of(2) {
            (HabitablePlanet, "Eos")
        } else {
            (IceWorld, "Rime")
        };
        let mut array = self.central(kind, name, 46 + offset);
        array.site = Some(SingularSite::DormantArray);
        array.hostile_remnant = Some(roll_hostile_remnant(&mut self.terrain, &array.kind));
        array.starting_infrastructure.push(InfrastructureSeed {
            tier: 3,
            ..infrastructure_seed(InfrastructureKind::Datacenter)
        });
        let mut furnace = self.central(VolcanicWorld, "Cinder", orbits[1] + offset);
        furnace.site = Some(SingularSite::TidalFurnace);
        [vein, array, furnace]
    }

    /// Spend the remaining body budget in full rings whenever possible. An
    /// odd shared body stays near the star, with no privileged district.
    fn support(&mut self, mut count: usize) -> Vec<StartingLocation> {
        use LocationKind::*;
        let mut planets = Vec::with_capacity(count);
        let n = self.homes.len();
        if n == 2 {
            // Compact systems always have a shared garden. In a minimum
            // sized asteroid system the only spare body must be a belt.
            let last_belt = self.shape == Shape::AsteroidBelt && count == 1;
            if self.shape == Shape::Compact || (!last_belt && count % 2 == 1) {
                planets.push(self.central(HabitablePlanet, "Dawn", 165));
                count -= 1;
            }
            if !count.is_multiple_of(n) {
                planets.push(self.central(AsteroidCluster, "Silver Belt", 140));
                count -= 1;
            }
        }
        let ice = (IceWorld, ["Frost", "Nix"]);
        let garden = (HabitablePlanet, ["Haven", "Arcadia"]);
        let belt = (AsteroidCluster, ["Quartz Belt", "Jade Belt"]);
        let (first, second) = match self.shape {
            Shape::Compact => (ice, garden),
            Shape::Frontier => (garden, ice),
            Shape::AsteroidBelt => (belt, roll_from_slice(&mut self.terrain, &[ice, garden])),
            Shape::TwinMoons => (roll_from_slice(&mut self.terrain, &[ice, garden]), belt),
        };
        let rings = [
            first,
            second,
            (VolcanicWorld, ["Scoria", "Caldera"]),
            (GasGiant, ["Cirrus", "Zephyr"]),
            (HabitablePlanet, ["Vale", "Oasis"]),
        ];
        for ((kind, names), radius) in rings
            .into_iter()
            .take(count / n)
            .zip(self.shape.radii().into_iter().skip(1))
        {
            planets.extend(self.ring(kind, names, radius));
        }
        planets
    }
}

pub(super) fn generate(
    ruleset: &RulesetDocument,
    scenario: &ScenarioDocument,
    skirmish: &starforge_core::config::SkirmishConfig,
    attempt: u8,
    fallback: bool,
) -> Result<(String, Vec<StartingLocation>), ContentError> {
    use LocationKind::*;
    use Shape::*;
    let world = &ruleset.world;
    let players = &scenario.players;
    let n = players.len().max(2);
    let ids: std::collections::BTreeSet<_> = players.iter().map(|p| p.id).collect();
    let bots = &skirmish.bot_players;
    if !(1..=4).contains(&players.len())
        || !ruleset.balance.spatial
        || ids.len() != players.len()
        || (players.len() == 1 && !bots.is_empty())
        || bots.iter().any(|p| !ids.contains(p))
        || bots.iter().collect::<std::collections::BTreeSet<_>>().len() != bots.len()
    {
        return Err(ContentError::Validation(
            "Choose one to four distinct players in a spatial match, with a separate seat for each bot.".into()
        ));
    }
    let full = ruleset.balance.is_full_match();
    let (minimum, maximum) = if full { (14, 22) } else { (12, 20) };
    if n == 2
        && (world.body_count_min < minimum
            || world.body_count_max > maximum
            || world.body_count_min > world.body_count_max)
    {
        return Err(ContentError::Validation(format!(
            "This match needs {minimum}–{maximum} orbiting bodies."
        )));
    }

    // Rerolls change the phases, never the requested seed, district owners,
    // number of worlds, or system type. Solo uses the same draws as a duel.
    let mut rng = SeededRng::new(scenario.seed.0);
    let mut count = if n == 2 {
        usize::from(rng.roll_inclusive_u8(world.body_count_min, world.body_count_max))
    } else {
        n * if full { 6 } else { 5 } + 3
    };
    // Twin duels need at least 14 bodies to keep a gas ring and one more neutral world.
    let shapes = [TwinMoons, Frontier, AsteroidBelt, Compact];
    let skip_twins = n == 2 && world.body_count_max < 14;
    let shape = roll_from_slice(&mut rng, &shapes[usize::from(skip_twins)..]);
    if shape == TwinMoons {
        count = count.max(14);
    }
    let mut seats: Vec<_> = players.iter().map(Some).collect();
    if n > 2 {
        rng.shuffle(&mut seats);
    }
    seats.resize(n, None);
    let mut angles = SeededRng::new(rng.next_u64().wrapping_add(u64::from(attempt)));
    let rotation = (angles.next_u64() % u64::from(TURN)) as u32;
    let homes: Vec<_> = (0..n)
        .map(|i| {
            let jitter = if fallback {
                0
            } else {
                angles.next_u64() as u32 % 14_001
            };
            (rotation + TURN / n as u32 * i as u32 + jitter) % TURN
        })
        .collect();
    let mut layout = Layout {
        world,
        terrain: rng,
        angles,
        homes,
        shape,
        fallback,
    };
    let mut bodies = Vec::with_capacity(count);
    for (i, seat) in seats.into_iter().enumerate() {
        bodies.push(solar::spatial_body(
            world,
            &mut layout.terrain,
            i as u32 + 1,
            HabitablePlanet,
            if seat.is_some() { "Prime" } else { "Antares" },
            orbit(760, layout.homes[i]),
            Settlement::Home(seat),
        ));
    }
    let moons = layout.moons(None);
    let twins = if shape == TwinMoons {
        layout.moons(Some(&moons))
    } else {
        Vec::new()
    };
    let rocks = layout.ring(BarrenWorld, ["Flint", "Chert"], 680);
    let mut gas = layout.ring(GasGiant, ["Orison", "Tempest"], shape.radii()[0]);
    let mut support = layout.support(count - 4 * n - 3 - twins.len());
    let prizes = layout.prizes(support.iter().any(|b| b.kind == IceWorld));
    if n == 2 {
        // Preserve the duel order: two homes, then moon/rock for each home.
        for (moon, rock) in moons.into_iter().zip(rocks) {
            bodies.extend([moon, rock]);
        }
        bodies.push(gas.remove(0));
        bodies.extend(prizes);
        bodies.push(support.remove(0));
        bodies.extend(gas);
        bodies.extend(support);
        bodies.extend(twins);
    } else {
        bodies.extend(moons);
        bodies.extend(rocks);
        bodies.extend(gas);
        bodies.extend(support);
        bodies.extend(twins);
        bodies.extend(prizes);
    }
    debug_assert_eq!(bodies.len(), count);
    for (i, b) in bodies.iter_mut().enumerate() {
        b.location_id = i as u32 + 1;
    }
    Ok((shape.name().into(), bodies))
}

#[cfg(test)]
mod tests {
    use super::*;
    use starforge_core::MatchSeed;
    use std::collections::BTreeSet;

    fn documents(mode: &str) -> (RulesetDocument, ScenarioDocument) {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        (
            load_ruleset_document(root.join(format!("content/ruleset.{mode}.yaml"))).unwrap(),
            load_scenario_document(root.join(format!("scenarios/{mode}.yaml"))).unwrap(),
        )
    }

    // Check the entire orbit, including worst-case conjunctions. Each home
    // system occupies the radial envelope swept out by its satellites.
    fn check_clearance(bodies: &[StartingLocation]) {
        let band = |o: Orbit| match o.parent {
            Some(id) => (bodies[id as usize - 1].orbit.unwrap(), o.radius),
            None => (o, 0),
        };
        for (i, a) in bodies.iter().enumerate() {
            let a = a.orbit.unwrap();
            for b in &bodies[..i] {
                let b = b.orbit.unwrap();
                let (left, x) = band(a);
                let (right, y) = band(b);
                if left == right {
                    if x > 0 && y > 0 {
                        assert_eq!(a.parent, b.parent);
                        assert_eq!(a.period_ticks, b.period_ticks);
                        assert_eq!(a.phase_mdeg.abs_diff(b.phase_mdeg), TURN / 2);
                    }
                    assert_eq!(x.max(y), 48);
                } else if left.radius == right.radius {
                    // At least 60° apart means the chord is at least one radius.
                    assert_eq!(left.period_ticks, right.period_ticks);
                    let gap = left.phase_mdeg.abs_diff(right.phase_mdeg);
                    assert!(gap.min(TURN - gap) >= 60_000);
                    assert!(left.radius >= x + y + 24);
                } else {
                    assert!(left.radius.abs_diff(right.radius) >= x + y + 24);
                }
            }
        }
    }

    #[test]
    fn candidates_vary_composition_and_keep_clearance_at_every_speed() {
        for mode in ["skirmish", "full"] {
            let (mut rules, mut scenario) = documents(mode);
            for n in 2..=4 {
                configure_seats(&mut rules, &mut scenario, &vec![None; n]).unwrap();
                let mut slow = rules.clone();
                slow.world.orbit_speed_multiplier = std::num::NonZeroU32::MIN;
                let mut shapes = BTreeSet::new();
                let mut mixes = BTreeSet::new();
                for seed in 0..128 {
                    scenario.seed = MatchSeed(seed);
                    let candidate = |r: &RulesetDocument| {
                        generate(r, &scenario, r.balance.skirmish.as_ref().unwrap(), 0, false)
                            .unwrap()
                    };
                    let (shape, bodies) = candidate(&rules);
                    shapes.insert(shape);
                    let mut mix: Vec<_> = bodies.iter().map(|b| b.kind.clone()).collect();
                    mix.sort();
                    assert_eq!(mix.iter().collect::<BTreeSet<_>>().len(), 7);
                    mixes.insert(mix);
                    check_clearance(&bodies);
                    let (_, unscaled) = candidate(&slow);
                    for (fast, slow) in bodies.iter().zip(unscaled) {
                        let a = fast.orbit.unwrap();
                        let b = slow.orbit.unwrap();
                        assert_eq!(
                            a,
                            Orbit {
                                period_ticks: b.period_ticks.div_ceil(3),
                                ..b
                            }
                        );
                    }
                }
                assert_eq!(shapes.len(), 4);
                assert!(mixes.len() >= 3);
            }
        }
    }

    #[test]
    fn symmetric_fallback_is_checked_for_every_shape_and_table() {
        for mode in ["skirmish", "full"] {
            let (mut rules, mut scenario) = documents(mode);
            for n in 1..=4 {
                configure_seats(&mut rules, &mut scenario, &vec![None; n]).unwrap();
                let ids: Vec<_> = scenario.players.iter().map(|p| p.id).collect();
                let mut shapes = BTreeSet::new();
                for seed in 0..64 {
                    scenario.seed = MatchSeed(seed);
                    let (bodies, report) = balanced_system(&rules, &scenario, &ids, 0).unwrap();
                    assert!(report.passed && report.matched_starts && report.fallback);
                    assert_eq!(
                        report.home_moons,
                        if report.archetype == "twin_moons" {
                            2
                        } else {
                            1
                        }
                    );
                    check_clearance(&bodies);
                    shapes.insert(report.archetype);
                    if shapes.len() == 4 {
                        break;
                    }
                }
                assert_eq!(shapes.len(), 4);
            }
        }
    }

    #[test]
    fn forced_hazards_cannot_bypass_the_final_check() {
        let (mut rules, scenario) = documents("full");
        rules
            .balance
            .world_roles
            .get_mut(&LocationKind::BarrenWorld)
            .unwrap()
            .forced_hazard = true;
        let error = compile_scenario_bundle(&rules, &scenario).unwrap_err();
        assert!(
            matches!(error, ContentError::Validation(message) if message.contains("No balanced"))
        );
    }

    #[test]
    fn a_brief_nine_tick_advantage_triggers_a_deterministic_retry() {
        let (mut rules, mut scenario) = documents("full");
        configure_seats(&mut rules, &mut scenario, &[None, None]).unwrap();
        scenario.seed = MatchSeed(141);
        let (_, bodies) = generate(
            &rules,
            &scenario,
            rules.balance.skirmish.as_ref().unwrap(),
            0,
            false,
        )
        .unwrap();
        let initial = parity::assess(&rules.balance, &bodies, &[PlayerId(1), PlayerId(2)]);
        assert_eq!(
            initial
                .checks
                .iter()
                .find(|c| c.metric == "rich_barren")
                .unwrap()
                .max_gap,
            9
        );
        assert!(!initial.passed);
        let accepted = compile_scenario_config(&rules, &scenario).unwrap();
        assert_eq!(
            accepted,
            compile_scenario_config(&rules, &scenario).unwrap()
        );
        assert_eq!(accepted.seed, scenario.seed);
        let report = accepted.parity.unwrap();
        assert!(report.passed && !report.fallback);
        assert_eq!(report.attempts, 2);
        assert_eq!((report.sample_step, report.window_ticks), (1, 240));
    }

    #[test]
    fn custom_duel_budgets_always_fit() {
        for (mode, range) in [("skirmish", 12..=20), ("full", 14..=22)] {
            let (mut rules, mut scenario) = documents(mode);
            for count in range {
                rules.world.body_count_min = count;
                rules.world.body_count_max = count;
                for seed in 0..32 {
                    scenario.seed = MatchSeed(seed);
                    let (_, bodies) = generate(
                        &rules,
                        &scenario,
                        rules.balance.skirmish.as_ref().unwrap(),
                        0,
                        false,
                    )
                    .unwrap();
                    assert_eq!(bodies.len(), usize::from(count));
                    check_clearance(&bodies);
                }
            }
        }
    }
}
