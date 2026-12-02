use super::*;
use starforge_core::{
    EventKind, GameSession, LocationKind, TerritoryState, VictoryState, config::Personality,
    frame::Frame,
};

#[derive(Default)]
struct Stretches {
    label: &'static str,
    since: Option<u64>,
    // Length, seed and first tick. Intervals are half-open.
    intervals: Vec<(u64, u64, u64)>,
}
impl Stretches {
    fn observe(&mut self, active: bool, seed: u64, tick: u64) {
        if active {
            self.since.get_or_insert(tick);
        } else if let Some(start) = self.since.take() {
            self.intervals.push((tick - start, seed, start));
            if tick - start <= 40 {
                return;
            }
            println!(
                "  {} seed {seed} ticks {start}..{tick} ({} ticks)",
                self.label,
                tick - start
            );
        }
    }
    fn report(&mut self, label: &str) {
        if self.intervals.is_empty() {
            println!("{label}: no such ticks");
            return;
        }
        self.intervals
            .sort_by_key(|&(length, seed, start)| (std::cmp::Reverse(length), seed, start));
        print!(
            "{label}: {} stretches over 40 ticks; longest",
            self.intervals.iter().filter(|i| i.0 > 40).count()
        );
        for &(len, seed, start) in self.intervals.iter().take(3) {
            print!("   {len} ticks (seed {seed}, {start}..{})", start + len);
        }
        println!();
    }
}

fn useful_affordable(f: &Frame) -> bool {
    if f.training_option.as_ref().is_some_and(|o| o.enabled) {
        return true;
    }
    f.bodies.iter().any(|b| {
        [&b.survey, &b.claim, &b.pacify]
            .into_iter()
            .flatten()
            .any(|o| o.enabled)
            || b.infrastructure.iter().flatten().any(|i| {
                i.repair.as_ref().is_some_and(|o| o.enabled)
                    || (i.upgrade.as_ref().is_some_and(|o| o.enabled)
                        && match i.kind.as_str() {
                            "energy_producer" => f.compute.energy <= f.compute.capacity,
                            "datacenter" => f.compute.capacity <= f.compute.energy,
                            "mining_site" => true,
                            _ => false,
                        })
            })
    })
}

fn measure(
    game: &GameSession,
    side: PlayerId,
    seed: u64,
    stretches: &mut [Stretches; 2],
) -> Result<(), DynError> {
    let work = game.state().transits.iter().any(|t| t.player_id == side)
        || game
            .state()
            .locations
            .iter()
            .any(|l| l.controller == Some(side) && !l.infrastructure_projects.is_empty());
    let training = game
        .state()
        .players
        .iter()
        .find(|p| p.player_id == side)
        .unwrap()
        .training
        .is_some();
    let tick = game.current_tick().0;
    let idle = !work && !useful_affordable(&game.frame(side, usize::MAX)?);
    stretches[0].observe(idle, seed, tick);
    stretches[1].observe(!work && training, seed, tick);
    Ok(())
}

pub(super) fn bot_matches(
    first: u64,
    count: u32,
    personalities: [Personality; 2],
    side: PlayerId,
    trace: bool,
) -> Result<(), DynError> {
    let last = first
        .checked_add(u64::from(count - 1))
        .ok_or("Seed range exceeds u64")?;
    let mut stretches = ["idle", "training only"].map(|label| Stretches {
        label,
        ..Default::default()
    });
    let mut both_sources = 0;
    let mut analytical = Vec::new();
    let mut finishes = Vec::new();
    let mut wins = [0_u32; 2];
    let mut world_totals = [0_u64; 2];
    let mut tier_totals = [0_u64; 2];
    println!("seed winner tick  P1(worlds tier)  P2(worlds tier)");
    for seed in first..=last {
        let mut harness = starforge_scenarios::spatial_skirmish_harness(seed)?;
        let config = harness
            .game_config
            .balance
            .skirmish
            .as_mut()
            .ok_or("Missing skirmish configuration")?;
        config.bot_players = harness.scenario_config.player_ids.clone();
        config.personalities = config
            .bot_players
            .iter()
            .copied()
            .zip(personalities)
            .collect();
        let mut game = harness.instantiate_session(SessionId::new(1));
        while game.current_tick().0 < 3600 && game.state().victory == VictoryState::Ongoing {
            measure(&game, side, seed, &mut stretches)?;
            game.advance_tick();
        }
        for span in &mut stretches {
            span.observe(false, seed, game.current_tick().0);
        }
        for event in game.event_log() {
            if event.player_id == Some(side)
                && matches!(
                    event.kind,
                    EventKind::TrainingRunCompleted { achieved_tier: 2 }
                )
            {
                analytical.push(event.tick_id.0);
            }
        }
        if trace {
            for e in game.frame(side, 0)?.events {
                println!("  t={} {}", e.tick, e.text);
            }
        }
        if let Some(error) = game.event_log().iter().find_map(|e| match &e.kind {
            EventKind::CommandRejected { error, .. } => Some(error),
            _ => None,
        }) {
            return Err(format!("Seed {seed} rejected a bot order: {error}").into());
        }
        let mut sides = Vec::new();
        for (side, p) in game.state().players.iter().enumerate() {
            let worlds = game
                .state()
                .locations
                .iter()
                .filter(|l| {
                    l.controller == Some(p.player_id) && l.territory == TerritoryState::Owned
                })
                .count();
            sides.push(format!("{worlds} {}", p.model_tier));
            world_totals[side] += worlds as u64;
            tier_totals[side] += u64::from(p.model_tier);
        }
        let tick = game.current_tick().0;
        let outcome = match game.state().victory {
            VictoryState::Won { winner } => {
                let side = game
                    .state()
                    .players
                    .iter()
                    .position(|p| p.player_id == winner)
                    .expect("winner is a player");
                if [LocationKind::GasGiant, LocationKind::AsteroidCluster]
                    .iter()
                    .all(|kind| {
                        game.state()
                            .locations
                            .iter()
                            .any(|l| &l.kind == kind && l.controller == Some(winner))
                    })
                {
                    both_sources += 1;
                }
                wins[side] += 1;
                finishes.push(tick);
                format!("P{} (model)", winner.0)
            }
            VictoryState::Ongoing => "unfinished".into(),
        };
        println!("{seed} {outcome} {tick}  {}  {}", sides[0], sides[1]);
    }
    println!(
        "P1 wins {}  P2 wins {}  unfinished {}",
        wins[0],
        wins[1],
        count - wins[0] - wins[1]
    );
    if !finishes.is_empty() {
        finishes.sort_unstable();
        let middle = finishes.len() / 2;
        let twice_median = finishes[middle] + finishes[(finishes.len() - 1) / 2];
        println!(
            "Finish tick median {}{}  range {}–{}",
            twice_median / 2,
            if twice_median % 2 == 1 { ".5" } else { "" },
            finishes[0],
            finishes[finishes.len() - 1]
        );
    }
    println!(
        "Winner held both scarce sources in {both_sources}/{} finishes",
        finishes.len()
    );
    analytical.sort_unstable();
    if let (Some(first), Some(last)) = (analytical.first(), analytical.last()) {
        println!(
            "P{} Analytical tick median {} range {first}–{last}",
            side.0,
            (analytical[analytical.len() / 2] + analytical[(analytical.len() - 1) / 2]) as f64
                / 2.0
        );
    }
    stretches[0].report("No work or useful affordable action");
    stretches[1].report("Training only");
    for side in 0..2 {
        let tenths = |sum: u64| {
            let scaled = (10 * sum + u64::from(count / 2)) / u64::from(count);
            format!("{}.{}", scaled / 10, scaled % 10)
        };
        println!(
            "P{} mean worlds {}  mean tier {}",
            side + 1,
            tenths(world_totals[side]),
            tenths(tier_totals[side])
        );
    }
    Ok(())
}
