//! Seeded competitive systems. A star sets the home band, then its climate
//! biases the kinds of worlds on the surrounding rings.
use super::*;
use solar::Settlement;
use starforge_core::{
    config::{PlanetFocus, SingularSite, StarKind, SystemStar},
    orbit::Orbit,
};

const TURN: u32 = 360_000;
const ROCK_DISTANCE: u32 = 80;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Axes {
    pub star: SystemStar,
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
        // The first random word chooses the star and seeds the separate stream
        // for the other settings. Keep their existing draws stable.
        let kind = starforge_core::system::star_kind(seed);
        let home = match kind {
            StarKind::RedDwarf => 520,
            StarKind::OrangeDwarf => 600,
            StarKind::YellowDwarf => 680,
            StarKind::YellowWhite => 760,
        };
        let star = SystemStar {
            kind,
            habitable_inner: home * 4 / 5,
            habitable_outer: home * 6 / 5,
        };
        let mut rng = SeededRng::new(seed);
        Self {
            star,
            spacing: rng.roll_inclusive_u8(0, 100),
            planet_focus: roll_from_slice(&mut rng, &[Habitable, Ice, AsteroidBelt, Volcanic]),
            home_moons: rng.roll_inclusive_u8(1, 2),
            // One third of systems keep standard motion. Split the rest
            // evenly between two slower and two faster rates.
            orbit_speed_percent: roll_from_slice(&mut rng, &[50, 75, 100, 100, 125, 150]),
        }
    }

    fn home_radius(self) -> u32 {
        (self.star.habitable_inner + self.star.habitable_outer) / 2
    }

    pub(super) fn in_habitable_zone(self, radius: u32) -> bool {
        (self.star.habitable_inner..=self.star.habitable_outer).contains(&radius)
    }

    // Two hot orbits, one temperate orbit outside the home moons, then four
    // cold orbits. Every slot has room for another 16 units of radial jitter.
    fn radii(self) -> [u32; 7] {
        let h = self.home_radius();
        [
            (164, h - 270),
            (h - 210, h - 176),
            (h + 80, h + 88),
            (h + 260, h + 365),
            (h + 320, h + 455),
            (h + 390, h + 545),
            (h + 450, h + 630),
        ]
        .map(|(compact, frontier)| compact + (frontier - compact) * u32::from(self.spacing) / 100)
    }

    // Relative game weights, ordered as in RING_KINDS. Sample a slot
    // conditional on kind for guaranteed worlds, and a kind conditional
    // on slot for the remaining worlds.
    fn weights(self, radius: u32) -> [u8; 6] {
        if radius < self.star.habitable_inner {
            [0, 0, 5, 45, 3, 27]
        } else if self.in_habitable_zone(radius) {
            [50, 0, 10, 5, 5, 25]
        } else if radius < self.home_radius() * 5 / 3 {
            [0, 35, 30, 2, 30, 12]
        } else {
            [0, 55, 10, 1, 35, 6]
        }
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

use LocationKind::*;
const GAS: usize = 4;
const RING_KINDS: [(LocationKind, [&str; 2]); 6] = [
    (HabitablePlanet, ["Haven", "Arcadia"]),
    (IceWorld, ["Frost", "Nix"]),
    (AsteroidCluster, ["Quartz Belt", "Jade Belt"]),
    (VolcanicWorld, ["Scoria", "Caldera"]),
    (GasGiant, ["Cirrus", "Zephyr"]),
    (BarrenWorld, ["Basalt", "Tuff"]),
];

fn weighted(rng: &mut SeededRng, weights: &[u8]) -> usize {
    let total: u64 = weights.iter().map(|&w| u64::from(w)).sum();
    let mut ticket = rng.next_u64() % total;
    for (index, &weight) in weights.iter().enumerate() {
        if ticket < u64::from(weight) {
            return index;
        }
        ticket -= u64::from(weight);
    }
    unreachable!("each weighted draw has at least one eligible orbit or kind")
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
    // Compute the phase that reaches the requested angle relative to a
    // home halfway through the shared launch window.
    fn mid_opening_offset(&self, radius: u32, target: u32) -> u32 {
        let motion = |r| {
            let mut orbit = self.axes.stellar_orbit(r, 0);
            orbit.period_ticks = orbit
                .period_ticks
                .div_ceil(self.world.orbit_speed_multiplier.get());
            orbit.angle(u64::from(parity::WINDOW / 2))
        };
        (TURN + target + motion(self.axes.home_radius()) - motion(radius)) % TURN
    }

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
        let h = self.axes.home_radius();
        let local = radius == h - ROCK_DISTANCE;
        let offset = if local {
            // The rock catches up sooner on small, fast systems. Give it
            // enough head start to reach conjunction near mid-opening.
            self.mid_opening_offset(radius, 0).min(TURN - 6_000)
        } else if self.fallback && kind == GasGiant {
            // On tiny duels a lone ice world may also supply volatiles.
            // Keep the paired gas giants close to their own starts.
            self.mid_opening_offset(radius, 0)
        } else {
            (self.angles.next_u64() % u64::from(TURN)) as u32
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

    fn prizes(&mut self) -> [StartingLocation; 3] {
        use LocationKind::*;
        let mut orbits = [76, 106];
        self.terrain.shuffle(&mut orbits);
        let offset = u32::from(self.terrain.roll_inclusive_u8(0, 10));
        let mut vein = self.central(AsteroidCluster, "Amber Belt", orbits[0] + offset);
        vein.site = Some(SingularSite::DeepVein);
        // The guarded site needs a third flight, so it stays near the star.
        // A volcanic surface supports its tier-three datacenter in this heat.
        let mut array = self.central(VolcanicWorld, "Pyre", 46 + offset);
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

    /// Choose actual radii before placing worlds. A single draw applies to
    /// all seats on a ring. Only duel maps can have one leftover world.
    fn support(&mut self, count: usize) -> (Vec<StartingLocation>, Vec<StartingLocation>) {
        let n = self.homes.len();
        let mut planets = Vec::with_capacity(count);
        let mut slots = self
            .axes
            .radii()
            .map(|r| r + u32::from(self.terrain.roll_inclusive_u8(0, 16)))
            .to_vec();
        let focus = match self.axes.planet_focus {
            PlanetFocus::Habitable => 0,
            PlanetFocus::Ice => 1,
            PlanetFocus::AsteroidBelt => 2,
            PlanetFocus::Volcanic => 3,
        };
        let axes = self.axes;
        let mut choose_slot = |kind: usize, terrain: &mut SeededRng| {
            let weights: Vec<_> = slots
                .iter()
                .map(|&radius| {
                    // Leave the local district free of the mandatory gas ring.
                    if kind == GAS && radius.abs_diff(axes.home_radius()) <= 250 {
                        0
                    } else {
                        axes.weights(radius)[kind]
                    }
                })
                .collect();
            slots.remove(weighted(terrain, &weights))
        };
        let gas_radius = choose_slot(GAS, &mut self.terrain);
        let gas = self.ring(GasGiant, ["Orison", "Tempest"], gas_radius);
        let (kind, names) = RING_KINDS[focus].clone();
        if count == 1 {
            // A lone rare deposit belongs by the contested core. A lone
            // temperate or cold world must stay in its own climate band.
            if matches!(kind, VolcanicWorld | AsteroidCluster) {
                planets.push(self.central(kind, names[0], 140));
            } else {
                let radius = choose_slot(focus, &mut self.terrain);
                // Bisect the actual home angles at mid-opening. Pick either
                // side of the star to avoid favoring a particular seat.
                let arc = (self.homes[1] + TURN - self.homes[0]) % TURN;
                let side = u32::from(self.angles.roll_inclusive_u8(0, 1)) * (TURN / 2);
                let phase =
                    (self.homes[0] + self.mid_opening_offset(radius, arc / 2 + side)) % TURN;
                planets.push(self.neutral(kind, names[0], self.axes.stellar_orbit(radius, phase)));
            }
            return (gas, planets);
        }
        let radius = choose_slot(focus, &mut self.terrain);
        planets.extend(self.ring(kind, names, radius));
        if !count.is_multiple_of(n) {
            let (kind, _) =
                RING_KINDS[weighted(&mut self.terrain, &self.axes.weights(140))].clone();
            planets.push(self.central(kind, "Dawn", 140));
        }
        self.terrain.shuffle(&mut slots);
        let mut used = [0; RING_KINDS.len()];
        used[focus] = 1;
        for radius in slots.into_iter().take(count / n - 1) {
            let index = weighted(&mut self.terrain, &self.axes.weights(radius));
            let (kind, names) = RING_KINDS[index].clone();
            let mut ring = self.ring(kind, names, radius);
            used[index] += 1;
            if used[index] > 1 {
                for b in &mut ring {
                    b.name.push_str(&format!(" ({})", used[index]));
                }
            }
            planets.extend(ring);
        }
        (gas, planets)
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
            axes.stellar_orbit(axes.home_radius(), layout.homes[i]),
            Settlement::Home(seat),
        ));
    }
    let moons = layout.moons(None);
    let twins = if axes.home_moons == 2 {
        layout.moons(Some(&moons))
    } else {
        Vec::new()
    };
    let rocks = layout.ring(
        BarrenWorld,
        ["Flint", "Chert"],
        axes.home_radius() - ROCK_DISTANCE,
    );
    let (mut gas, mut support) = layout.support(count - 4 * n - 3 - twins.len());
    let prizes = layout.prizes();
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
    fn each_star_allows_all_spacing_focus_moon_and_speed_combinations() {
        let settings: BTreeSet<_> = (0..400_000)
            .map(|seed| Axes::roll(SeededRng::new(seed).next_u64()))
            .collect();
        assert_eq!(settings.len(), 4 * 101 * 4 * 2 * 5);
        for axes in settings {
            assert!([50, 75, 100, 125, 150].contains(&axes.orbit_speed_percent));
            let radii = axes.radii();
            assert!(radii.windows(2).all(|w| w[1] - w[0] >= 40));
            assert!(axes.in_habitable_zone(axes.home_radius()));
            assert!(axes.in_habitable_zone(radii[2] + 16));
            assert!(radii[1] + 16 < axes.star.habitable_inner);
            assert!(radii[3] > axes.star.habitable_outer);
            if axes.spacing > 0 {
                let closer = Axes {
                    spacing: axes.spacing - 1,
                    ..axes
                }
                .radii();
                assert!(radii[3] > closer[3] && radii[4] > closer[4]);
                assert!(radii.iter().zip(closer).all(|(&r, c)| r >= c));
            }
        }
    }

    #[test]
    fn lone_rare_deposits_keep_both_duel_starts_in_reach() {
        for (mode, seed) in [("skirmish", 567), ("full", 2962)] {
            let (rules, mut scenario) = documents(mode);
            scenario.seed = MatchSeed(seed);
            let map = compile_scenario_config(&rules, &scenario).unwrap();
            let report = map.parity.unwrap();
            assert!(report.passed);
            let rare = report.checks.iter().find(|c| c.metric == "rare").unwrap();
            assert!(rare.max_gap <= 25);
            assert!(map.starting_locations.iter().any(|b| {
                b.site.is_none() && b.kind == VolcanicWorld && b.orbit.unwrap().radius == 140
            }));
        }
    }

    #[test]
    fn actual_rings_favor_hot_volcanoes_and_cold_giants_but_allow_exceptions() {
        let (mut rules, mut scenario) = documents("full");
        configure_seats(&mut rules, &mut scenario, &[None; 4]).unwrap();
        let mut volcanoes = [0; 2];
        let mut giants = [0; 2];
        let mut belts = [0; 2];
        for seed in 0..1024 {
            scenario.seed = MatchSeed(seed);
            let (axes, bodies) = generate(
                &rules,
                &scenario,
                rules.balance.skirmish.as_ref().unwrap(),
                0,
                false,
            )
            .unwrap();
            for body in bodies.iter().filter(|b| b.site.is_none()) {
                let r = body.orbit.unwrap().radius;
                if axes.in_habitable_zone(r) {
                    continue;
                }
                let cold = usize::from(r > axes.star.habitable_outer);
                match body.kind {
                    VolcanicWorld => volcanoes[cold] += 1,
                    GasGiant => giants[cold] += 1,
                    AsteroidCluster => belts[cold] += 1,
                    _ => {}
                }
            }
        }
        assert!(volcanoes[0] > volcanoes[1] && volcanoes[1] > 0);
        assert!(giants[1] > giants[0] && giants[0] > 0);
        assert!(belts[1] > belts[0] && belts[0] > 0);
    }

    #[test]
    fn single_cold_or_temperate_world_bisects_duel_starts_midway_through_opening() {
        let (mut rules, mut scenario) = documents("skirmish");
        rules.world.body_count_min = 12;
        rules.world.body_count_max = 12;
        let mut covered = BTreeSet::new();
        for seed in 0..2048 {
            scenario.seed = MatchSeed(seed);
            let (axes, bodies) = generate(
                &rules,
                &scenario,
                rules.balance.skirmish.as_ref().unwrap(),
                0,
                false,
            )
            .unwrap();
            if !matches!(axes.planet_focus, PlanetFocus::Ice | PlanetFocus::Habitable) {
                continue;
            }
            let angle = |i: usize| {
                bodies[i]
                    .orbit
                    .unwrap()
                    .angle(u64::from(parity::WINDOW / 2))
            };
            let delta = |i| {
                let gap = angle(i).abs_diff(angle(10));
                gap.min(TURN - gap)
            };
            assert!(delta(0).abs_diff(delta(1)) <= 1);
            covered.insert((axes.star.kind, axes.planet_focus, axes.orbit_speed_percent));
        }
        assert_eq!(covered.len(), 4 * 2 * 5);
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
                    let neutral = |kind| {
                        bodies
                            .iter()
                            .filter(|b| {
                                b.kind == kind && b.site.is_none() && b.homeworld_of.is_none()
                            })
                            .count()
                    };
                    assert!(neutral(LocationKind::GasGiant) >= n);
                    let single = bodies.len() - moons - 3 * n - 3 == 1;
                    assert!(neutral(focus.clone()) >= if single { 1 } else { n });
                    for b in &bodies {
                        let r = b.orbit.unwrap().radius;
                        if b.kind == LocationKind::HabitablePlanet {
                            assert!(axes.in_habitable_zone(r));
                        }
                        if b.kind == LocationKind::IceWorld {
                            assert!(r > axes.star.habitable_outer);
                        }
                        if b.homeworld_of.is_some() {
                            assert_eq!(r, axes.home_radius());
                        }
                    }
                    let mut mix: Vec<_> = bodies.iter().map(|b| b.kind.clone()).collect();
                    mix.sort();
                    // Cold orbits can carry belts or giants instead of ice.
                    let kinds = mix.iter().collect::<BTreeSet<_>>();
                    assert_eq!(
                        kinds.len(),
                        6 + usize::from(kinds.contains(&LocationKind::IceWorld))
                    );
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
                        assert_eq!(a.period_ticks, b.period_ticks.div_ceil(3));
                        assert_eq!((a.parent, a.radius), (b.parent, b.radius));
                        assert_eq!(fast.kind, slow.kind);
                        // Only the local rocks and the lone climate-bound
                        // focus world compensate for drift at mid-opening.
                        if b.radius != axes.home_radius() - ROCK_DISTANCE
                            && !(single
                                && fast.kind == focus
                                && fast.homeworld_of.is_none()
                                && matches!(focus, IceWorld | HabitablePlanet))
                        {
                            assert_eq!(a.phase_mdeg, b.phase_mdeg);
                        }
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
                    assert_eq!(report.star, Some(axes.star));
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
        assert_eq!(report.star, initial.star);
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
