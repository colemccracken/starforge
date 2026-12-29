use crate::DynError;
use starforge_core::config::{MapParity, Personality, SystemLayout};
use std::collections::{BTreeMap, BTreeSet};

fn summary(p: &MapParity) -> String {
    let status = if p.passed { "passed" } else { "failed" };
    let fallback = if p.fallback {
        " (symmetric fallback)"
    } else {
        ""
    };
    let moons = if p.home_moons == 1 { "moon" } else { "moons" };
    let launches = p.window_ticks / p.sample_step + 1;
    let star = p.star.map_or_else(String::new, |s| {
        let kind: &str = s.kind.into();
        format!(
            "{} · habitable zone {}–{} · ",
            kind.replace('_', " "),
            s.habitable_inner,
            s.habitable_outer
        )
    });
    let system = match &p.layout {
        SystemLayout::Axes {
            spacing,
            planet_focus,
            orbit_speed_percent,
        } => {
            let focus: &str = (*planet_focus).into();
            format!(
                "spacing {spacing}/100 (compact to frontier) · orbital speed {orbit_speed_percent}% · {} focus",
                focus.replace('_', " ")
            )
        }
        SystemLayout::Legacy { archetype } => archetype.replace('_', " "),
    };
    format!(
        "{star}{system} · {} {moons} per home · parity {status} on attempt {}{fallback} · {launches} launch times through tick {}",
        p.home_moons, p.attempts, p.window_ticks
    )
}

pub(super) fn audit(
    mode: &str,
    players: u8,
    first: u64,
    count: u32,
    json: bool,
) -> Result<(), DynError> {
    let last = first
        .checked_add(u64::from(count - 1))
        .ok_or("Seed range exceeds u64")?;
    let rivals = vec![Personality::Standard; usize::from(players - 1)];
    let seats = if players == 1 {
        "solo".to_owned()
    } else {
        format!("{players} players")
    };
    let mut combinations = BTreeSet::new();
    let mut stars = BTreeMap::new();
    let mut speeds = BTreeMap::new();
    let mut counts = BTreeMap::new();
    let mut worst = BTreeMap::new();
    let (mut rerolled, mut fallback) = (0, 0);
    for seed in first..=last {
        let system = starforge_scenarios::spatial_match_with_rivals(seed, mode == "full", &rivals)?
            .scenario_config;
        let p = system.parity.ok_or("Missing map assessment")?;
        if !p.passed {
            return Err(format!("Seed {seed} failed map parity").into());
        }
        let bodies = system.starting_locations.len();
        if json {
            println!(
                "{}",
                serde_json::json!({
                    "mode":mode, "players":players, "seed":seed, "bodies":bodies, "parity":p,
                    "system":starforge_core::system::SystemIdentity::new(seed)
                })
            );
        } else if count == 1 {
            let identity = starforge_core::system::SystemIdentity::new(seed);
            println!(
                "{} · class {} · {mode} · {seats} · seed {seed} · {bodies} bodies",
                identity.name, identity.spectral_class
            );
            println!("{}", summary(&p));
            if players == 1 {
                println!("Solo compares the occupied and vacant home sites.");
            }
            println!(
                "Survey to claim in ticks. Worst time per start and largest simultaneous gap."
            );
            for c in p.checks {
                let cap = c
                    .time_limit
                    .map(|t| format!("   time limit {t}"))
                    .unwrap_or_default();
                println!(
                    "{:<16} {:<22} gap {:>2} / {:>2}{cap}",
                    c.metric,
                    format!("{:?}", c.seat_ticks),
                    c.max_gap,
                    c.gap_limit
                );
            }
        } else {
            let SystemLayout::Axes {
                spacing,
                planet_focus,
                orbit_speed_percent,
            } = p.layout
            else {
                return Err("Generated map is missing its settings".into());
            };
            let star = p.star.ok_or("Generated map is missing its star")?;
            combinations.insert((
                spacing,
                planet_focus,
                p.home_moons,
                orbit_speed_percent,
                star.kind,
            ));
            *stars.entry(star.kind).or_insert(0_u32) += 1;
            *speeds.entry(orbit_speed_percent).or_insert(0_u32) += 1;
            let row = counts.entry(planet_focus).or_insert([0_u32; 2]);
            row[usize::from(p.home_moons - 1)] += 1;
            rerolled += u32::from(p.attempts > 1);
            fallback += u32::from(p.fallback);
            for c in p.checks {
                let entry = worst.entry(c.metric).or_insert((0, c.gap_limit, first));
                if c.max_gap > entry.0 {
                    *entry = (c.max_gap, c.gap_limit, seed);
                }
            }
        }
    }
    if count > 1 && !json {
        println!(
            "{mode} · {seats} · seeds {first}–{last} · {count} passed · {rerolled} retried · {fallback} fallbacks"
        );
        println!(
            "{} distinct combinations · spacing {}–{} of 100",
            combinations.len(),
            combinations.first().unwrap().0,
            combinations.last().unwrap().0
        );
        println!(
            "Stars · {}",
            stars
                .into_iter()
                .map(|(kind, n)| {
                    let name: &str = kind.into();
                    format!("{} ({n})", name.replace('_', " "))
                })
                .collect::<Vec<_>>()
                .join(" · ")
        );
        println!(
            "Orbital speed · {}",
            speeds
                .iter()
                .map(|(rate, n)| format!("{rate}% ({n})"))
                .collect::<Vec<_>>()
                .join(" · ")
        );
        println!("{:<16} {:>9} {:>9}", "Planet focus", "1 moon", "2 moons");
        for (focus, [single, twin]) in counts {
            let name: &str = focus.into();
            println!("{name:<16} {single:>9} {twin:>9}");
        }
        println!("Largest simultaneous gaps in ticks");
        for (metric, (gap, limit, seed)) in worst {
            println!("{metric:<16} {gap:>2} / {limit:>2}   seed {seed}");
        }
    }
    Ok(())
}
