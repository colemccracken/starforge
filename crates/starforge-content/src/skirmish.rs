//! Seeded competitive systems. Keep a matched outer district at every home,
//! vary the economy and spacing between districts and the contested core.
use super::*;
use solar::Settlement;
use starforge_core::{
    config::{PlanetFocus, SingularSite},
    orbit::Orbit,
};

const TURN: u32 = 360_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Axes {
    pub spacing: u8,
    pub planet_focus: PlanetFocus,
    pub home_moons: u8,
    pub orbit_speed_percent: u8,
}

impl Axes {
    // Draw from a separate stream before table size, terrain, or phase retries
    // can affect the result. Every combination is available in either mode.
    fn roll(seed: u64) -> Self {
        use PlanetFocus::*;
        let mut rng = SeededRng::new(seed);
        Self {
            spacing: rng.roll_inclusive_u8(0, 100),
            planet_focus: roll_from_slice(&mut rng, &[Habitable, Ice, AsteroidBelt, Volcanic]),
            home_moons: rng.roll_inclusive_u8(1, 2),
            // One third of systems keep standard motion. Split the rest
            // evenly between two slower and two faster rates.
            orbit_speed_percent: roll_from_slice(&mut rng, &[50, 75, 100, 100, 125, 150]),
        }
    }

    // Move the gas and support rings out together. The two endpoints have
    // the same radial ordering and leave room for 16 units of ring jitter.
    // The home districts and the three singular sites stay in their safe bands.
    fn radii(self) -> [u32; 6] {
        [
            (300, 465),
            (350, 535),
            (240, 360),
            (190, 260),
            (400, 585),
            (450, 635),
        ]
        .map(|(compact, frontier)| compact + (frontier - compact) * u32::from(self.spacing) / 100)
    }

    /// Scale the period before spatial_body applies the ruleset multiplier.
    /// Rounding up at both divisions is equivalent to rounding up once.
    fn stellar_orbit(self, radius: u32, phase_mdeg: u32) -> Orbit {
        let period = 480 + radius * radius / 56;
        Orbit {
            radius,
            phase_mdeg,
            period_ticks: (period * 100).div_ceil(u32::from(self.orbit_speed_percent)),
            parent: None,
        }
    }
}

struct Layout<'a> {
    world: &'a WorldGenerationDocument,
    terrain: SeededRng,
    angles: SeededRng,
    homes: Vec<u32>,
    axes: Axes,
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
                parent: None, // assigned per home below
                radius: 48,
                phase_mdeg: 0,
                period_ticks: 540,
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
        let mut template = self.neutral(kind, names[0], self.axes.stellar_orbit(radius, 0));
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
        self.neutral(kind, name, self.axes.stellar_orbit(radius, phase))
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

    /// The chosen planet type gets the first complete ring. A small duel
    /// with just one spare world still gets that type near the shared sites.
    fn support(&mut self, count: usize) -> Vec<StartingLocation> {
        use LocationKind::*;
        let mut planets = Vec::with_capacity(count);
        let n = self.homes.len();
        let mut rings = [
            (HabitablePlanet, ["Haven", "Arcadia"]),
            (IceWorld, ["Frost", "Nix"]),
            (AsteroidCluster, ["Quartz Belt", "Jade Belt"]),
            (VolcanicWorld, ["Scoria", "Caldera"]),
            (GasGiant, ["Cirrus", "Zephyr"]),
        ];
        let first = match self.axes.planet_focus {
            PlanetFocus::Habitable => 0,
            PlanetFocus::Ice => 1,
            PlanetFocus::AsteroidBelt => 2,
            PlanetFocus::Volcanic => 3,
        };
        rings.swap(0, first);
        if count == 1 {
            let (kind, names) = &rings[0];
            return vec![self.central(kind.clone(), names[0], 140)];
        }
        if !count.is_multiple_of(n) {
            planets.push(self.central(HabitablePlanet, "Dawn", 140));
        }
        self.terrain.shuffle(&mut rings[1..]);
        for ((kind, names), radius) in rings
            .into_iter()
            .take(count / n)
            .zip(self.axes.radii().into_iter().skip(1))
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
) -> Result<(Axes, Vec<StartingLocation>), ContentError> {
    use LocationKind::*;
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
    // number of worlds, or any of the axes. Solo uses the same draws as a duel.
    let mut rng = SeededRng::new(scenario.seed.0);
    let mut axes = Axes::roll(rng.next_u64());
    let count = if n == 2 {
        // Only custom duel budgets below 14 cannot fit twin moons, gas
        // giants, both safe rocks, a planet of the chosen type and all sites.
        if world.body_count_max < 14 {
            axes.home_moons = 1;
        }
        let count = rng.roll_inclusive_u8(world.body_count_min, world.body_count_max);
        usize::from(if axes.home_moons == 2 {
            count.max(14)
        } else {
            count
        })
    } else {
        // Keep the same number of non-moons for both moon populations.
        let planets_per_home = if full { 5 } else { 4 };
        n * (planets_per_home + usize::from(axes.home_moons)) + 3
    };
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
        axes,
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
            axes.stellar_orbit(760, layout.homes[i]),
            Settlement::Home(seat),
        ));
    }
    let moons = layout.moons(None);
    let twins = if axes.home_moons == 2 {
        layout.moons(Some(&moons))
    } else {
        Vec::new()
    };
    let rocks = layout.ring(BarrenWorld, ["Flint", "Chert"], 680);
    let mut gas = layout.ring(GasGiant, ["Orison", "Tempest"], axes.radii()[0]);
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
    Ok((axes, bodies))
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
    fn every_spacing_focus_and_moon_count_can_coexist_at_each_orbital_speed() {
        let settings: BTreeSet<_> = (0..100_000)
            .map(|seed| Axes::roll(SeededRng::new(seed).next_u64()))
            .collect();
        assert_eq!(settings.len(), 101 * 4 * 2 * 5);
        for axes in settings {
            assert!([50, 75, 100, 125, 150].contains(&axes.orbit_speed_percent));
            let radii = axes.radii();
            assert!(radii.iter().all(|&r| (180..=640).contains(&r)));
            if axes.spacing > 0 {
                let closer = Axes {
                    spacing: axes.spacing - 1,
                    ..axes
                }
                .radii();
                assert!(radii[0] > closer[0] && radii[1] > closer[1]);
                assert!(radii.iter().zip(closer).all(|(&r, c)| r >= c));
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
                let mut combinations = BTreeSet::new();
                let mut mixes = BTreeSet::new();
                for seed in 0..128 {
                    scenario.seed = MatchSeed(seed);
                    let candidate = |r: &RulesetDocument| {
                        generate(r, &scenario, r.balance.skirmish.as_ref().unwrap(), 0, false)
                            .unwrap()
                    };
                    let (axes, bodies) = candidate(&rules);
                    combinations.insert((axes.planet_focus, axes.home_moons));
                    let moons = bodies
                        .iter()
                        .filter(|b| b.kind == LocationKind::Moon)
                        .count();
                    assert_eq!(moons, n * usize::from(axes.home_moons));
                    let focus = match axes.planet_focus {
                        PlanetFocus::Habitable => LocationKind::HabitablePlanet,
                        PlanetFocus::Ice => LocationKind::IceWorld,
                        PlanetFocus::AsteroidBelt => LocationKind::AsteroidCluster,
                        PlanetFocus::Volcanic => LocationKind::VolcanicWorld,
                    };
                    let [gas, first, ..] = axes.radii();
                    let on_ring = |kind, radius| {
                        bodies
                            .iter()
                            .filter(|b| {
                                b.kind == kind
                                    && b.site.is_none()
                                    && (radius..=radius + 16).contains(&b.orbit.unwrap().radius)
                            })
                            .count()
                    };
                    assert_eq!(on_ring(LocationKind::GasGiant, gas), n);
                    if bodies.len() - moons - 3 * n - 3 == 1 {
                        assert_eq!(on_ring(focus, 140), 1);
                    } else {
                        assert_eq!(on_ring(focus, first), n);
                    }
                    let mut mix: Vec<_> = bodies.iter().map(|b| b.kind.clone()).collect();
                    mix.sort();
                    assert_eq!(mix.iter().collect::<BTreeSet<_>>().len(), 7);
                    mixes.insert(mix);
                    check_clearance(&bodies);
                    let (slow_axes, unscaled) = candidate(&slow);
                    assert_eq!(axes, slow_axes);
                    for (fast, slow) in bodies.iter().zip(unscaled) {
                        let a = fast.orbit.unwrap();
                        let b = slow.orbit.unwrap();
                        let expected = if a.parent.is_some() {
                            540
                        } else {
                            let period = 480 + a.radius * a.radius / 56;
                            (period * 100).div_ceil(u32::from(axes.orbit_speed_percent))
                        };
                        assert_eq!(b.period_ticks, expected);
                        assert_eq!(
                            a,
                            Orbit {
                                period_ticks: b.period_ticks.div_ceil(3),
                                ..b
                            }
                        );
                    }
                }
                assert_eq!(combinations.len(), 8);
                assert!(mixes.len() >= 3);
            }
        }
    }

    #[test]
    fn symmetric_fallback_keeps_settings_at_each_orbital_speed() {
        for mode in ["skirmish", "full"] {
            let (mut rules, mut scenario) = documents(mode);
            for n in 1..=4 {
                configure_seats(&mut rules, &mut scenario, &vec![None; n]).unwrap();
                let ids: Vec<_> = scenario.players.iter().map(|p| p.id).collect();
                let mut combinations = BTreeSet::new();
                for seed in 0..512 {
                    scenario.seed = MatchSeed(seed);
                    let (axes, _) = generate(
                        &rules,
                        &scenario,
                        rules.balance.skirmish.as_ref().unwrap(),
                        0,
                        false,
                    )
                    .unwrap();
                    if !combinations.insert((
                        axes.planet_focus,
                        axes.home_moons,
                        axes.orbit_speed_percent,
                    )) {
                        continue;
                    }
                    let (bodies, report) = balanced_system(&rules, &scenario, &ids, 0).unwrap();
                    assert!(report.passed && report.matched_starts && report.fallback);
                    assert_eq!(report.home_moons, axes.home_moons);
                    assert_eq!(
                        report.layout,
                        starforge_core::config::SystemLayout::Axes {
                            spacing: axes.spacing,
                            planet_focus: axes.planet_focus,
                            orbit_speed_percent: axes.orbit_speed_percent,
                        }
                    );
                    check_clearance(&bodies);
                    if combinations.len() == 40 {
                        break;
                    }
                }
                assert_eq!(combinations.len(), 40);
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
        scenario.seed = MatchSeed(181);
        let (axes, bodies) = generate(
            &rules,
            &scenario,
            rules.balance.skirmish.as_ref().unwrap(),
            0,
            false,
        )
        .unwrap();
        let initial = parity::assess(&rules.balance, &bodies, &[PlayerId(1), PlayerId(2)], axes);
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
        assert_eq!(report.layout, initial.layout);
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
