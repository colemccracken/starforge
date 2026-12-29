use crate::DynError;
use starforge_core::config::{MapParity, Personality};
use std::collections::BTreeMap;

pub(super) fn summary(p: &MapParity) -> String {
    let status = if p.passed { "passed" } else { "failed" };
    let fallback = if p.fallback {
        " (symmetric fallback)"
    } else {
        ""
    };
    let moons = if p.home_moons == 1 { "moon" } else { "moons" };
    let launches = p.window_ticks / p.sample_step + 1;
    format!(
        "{} · {} {moons} per home · parity {status} on attempt {}{fallback} · {launches} launch times through tick {}",
        p.archetype.replace('_', " "),
        p.home_moons,
        p.attempts,
        p.window_ticks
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
    let mut layouts = BTreeMap::new();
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
                    "mode":mode, "players":players, "seed":seed, "bodies":bodies, "parity":p
                })
            );
        } else if count == 1 {
            println!("{mode} · {seats} · seed {seed} · {bodies} bodies");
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
            *layouts.entry(p.archetype).or_insert(0_u32) += 1;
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
        for (name, total) in layouts {
            println!("{name:<16} {total}");
        }
        println!("Largest simultaneous gaps in ticks");
        for (metric, (gap, limit, seed)) in worst {
            println!("{metric:<16} {gap:>2} / {limit:>2}   seed {seed}");
        }
    }
    Ok(())
}
