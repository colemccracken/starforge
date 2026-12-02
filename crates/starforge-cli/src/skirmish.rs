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
    if starforge_core::bot::shortage_exchange(f).is_some()
        || !f.incidents.is_empty()
        || f.bodies.iter().any(|b| {
            b.arsenal.as_ref().is_some_and(|a| a.build.enabled)
                || b.strike
                    .as_ref()
                    .is_some_and(|s| s.cripple.enabled || s.destroy.enabled)
        })
        || f.training_option.as_ref().is_some_and(|o| o.enabled)
    {
        return true;
    }
    f.agents.iter().any(|a| a.deploy.enabled)
        || f.research
            .iter()
            .flat_map(|r| &r.tracks)
            .any(|t| t.next.as_ref().is_some_and(|o| o.enabled))
        || f.bodies.iter().any(|b| {
            [&b.survey, &b.claim, &b.pacify, &b.raid]
                .into_iter()
                .flatten()
                .any(|o| o.enabled)
                || b.units.iter().flatten().any(|o| o.enabled)
                || b.relocate.as_ref().is_some_and(|o| o.enabled)
                || b.assault
                    .as_ref()
                    .is_some_and(|a| a.expedition.enabled && a.strength > a.defence)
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

// A toggle only counts as useful downtime activity if an available burst can resume the run.
fn overdrive_can_resume(game: &GameSession, side: PlayerId, f: &Frame) -> bool {
    if !f.training.as_ref().is_some_and(|r| r.stalled) {
        return false;
    }
    let mut projected = game.clone();
    for b in f.bodies.iter().filter(|b| {
        b.connected == Some(true) && b.overdrive.as_ref().is_some_and(|o| o.enabled && !o.on)
    }) {
        if projected
            .issue_frame_command(
                side,
                starforge_core::frame::Command::SetOverdrive {
                    body: b.id,
                    on: true,
                },
            )
            .is_ok()
            && projected
                .state()
                .players
                .iter()
                .find(|p| p.player_id == side)
                .and_then(|p| p.training.as_ref())
                .is_some_and(|r| !r.stalled)
        {
            return true;
        }
    }
    false
}

#[derive(Default)]
struct MaterialSamples {
    above: [u32; 3],
    above_planned: [u32; 3],
    count: u32,
}

impl MaterialSamples {
    fn sample(&mut self, f: &Frame, rules: &starforge_core::BalanceConfig) {
        use starforge_core::frame::Resources;
        let mut maximum = [0; 3];
        let mut offer = |cost: &Resources| {
            for (m, x) in maximum
                .iter_mut()
                .zip([cost.common, cost.volatiles, cost.rare])
            {
                *m = (*m).max(x);
            }
        };
        if let Some(o) = &f.training_option {
            offer(&o.cost);
        }
        if let Some(r) = &f.research {
            for o in r.tracks.iter().filter_map(|t| t.next.as_ref()).filter(|o| {
                o.enabled
                    || o.reason
                        .as_ref()
                        .is_some_and(|s| s.starts_with("Not enough"))
            }) {
                offer(&o.cost);
            }
        }
        for b in &f.bodies {
            for o in [&b.survey, &b.claim, &b.pacify, &b.raid]
                .into_iter()
                .flatten()
            {
                offer(&o.cost);
            }
            if let Some(o) = &b.assault {
                offer(&o.expedition.cost);
            }
            if let Some(a) = &b.arsenal {
                offer(&a.build.cost);
            }
            for u in b.units.iter().flatten() {
                offer(&u.cost);
            }
            if let Some(r) = &b.relocate {
                offer(&r.cost);
            }
            for i in b.infrastructure.iter().flatten() {
                for o in [&i.upgrade, &i.repair].into_iter().flatten().filter(|o| {
                    o.enabled
                        || o.reason
                            .as_ref()
                            .is_some_and(|s| s.starts_with("Not enough"))
                }) {
                    offer(&o.cost);
                }
            }
        }
        let mut planned = maximum;
        if let (Some(run), Some(mind)) = (&f.training, &rules.mind) {
            for tier in [run.target_tier, run.target_tier + 1]
                .into_iter()
                .filter(|tier| *tier <= rules.final_tier)
            {
                if let Some(cost) = mind.training_costs.get(&tier) {
                    for (m, price) in planned.iter_mut().zip([
                        cost.common_materials,
                        cost.volatiles,
                        cost.rare_materials,
                    ]) {
                        *m = (*m).max(price);
                    }
                }
            }
        }
        for (i, x) in [
            f.stockpiles.common,
            f.stockpiles.volatiles,
            f.stockpiles.rare,
        ]
        .into_iter()
        .enumerate()
        {
            self.above[i] += u32::from(x > 4 * maximum[i]);
            self.above_planned[i] += u32::from(x > 4 * planned[i]);
        }
        self.count += 1;
    }
}

fn measure(
    game: &GameSession,
    side: PlayerId,
    seed: u64,
    stretches: &mut [Stretches; 2],
) -> Result<(), DynError> {
    if game.state().players.iter().any(|p| {
        p.player_id == side && p.collapse == starforge_core::CommandCollapseState::Defeated
    }) {
        for span in stretches {
            span.observe(false, seed, game.current_tick().0);
        }
        return Ok(());
    }
    let work = game.state().transits.iter().any(|t| t.player_id == side)
        || game.state().locations.iter().any(|l| {
            l.military
                .siege
                .as_ref()
                .is_some_and(|s| s.attacker == side)
                || l.controller == Some(side)
                    && (!l.infrastructure_projects.is_empty()
                        || !l.military.queue.is_empty()
                        || l.friction.warhead_work.is_some()
                            && l.working_level(
                                starforge_core::InfrastructureKind::StrategicArsenal,
                            ) > 0
                        || l.military.siege.is_some())
        });
    let training = game
        .state()
        .players
        .iter()
        .find(|p| p.player_id == side)
        .unwrap()
        .training
        .is_some();
    let tick = game.current_tick().0;
    let work = work
        || game.state().players.iter().any(|p| {
            p.player_id == side
                && (p.relocating.is_some()
                    || p.research
                        .active_project
                        .as_ref()
                        .is_some_and(|r| !r.paused))
        });
    for player in &game.state().players {
        let b = &player.throughput;
        if b.reserved_for_model_upkeep
            + b.reserved_for_agents
            + b.reserved_for_research
            + b.reserved_for_training
            > player.economy.usable_throughput
        {
            return Err(format!(
                "Compute allocation exceeds production at seed {seed}, tick {tick}, player {}",
                player.player_id.0
            )
            .into());
        }
    }
    let idle = if work {
        false
    } else {
        let f = game.frame(side, usize::MAX)?;
        !useful_affordable(&f) && !overdrive_can_resume(game, side, &f)
    };
    stretches[0].observe(idle, seed, tick);
    stretches[1].observe(!work && training, seed, tick);
    Ok(())
}

pub(super) fn bot_matches(
    first: u64,
    count: u32,
    personalities: &[Personality],
    side: PlayerId,
    trace: bool,
    full: bool,
) -> Result<(), DynError> {
    let seats = personalities.len();
    if !(2..=4).contains(&seats) || usize::from(side.0) > seats {
        return Err("Choose two to four personalities and an occupied measurement seat.".into());
    }
    let mut defeats = vec![0; seats];
    let mut seat_counts = vec![[0; 6]; seats];
    let last = first
        .checked_add(u64::from(count - 1))
        .ok_or("Seed range exceeds u64")?;
    let mut stretches = ["idle", "training only"].map(|label| Stretches {
        label,
        ..Default::default()
    });
    let mut responded = [0_u32; 2]; // Repelled, captured after a defensive build order.
    let mut material = MaterialSamples::default();
    let mut stock_curve = std::collections::BTreeMap::<&str, [Vec<u32>; 3]>::new();
    let mut sample_stock = |label, resources: &starforge_core::ResourceStockpiles| {
        let values = stock_curve.entry(label).or_default();
        for (samples, value) in values.iter_mut().zip([
            resources.common_materials,
            resources.volatiles,
            resources.rare_materials,
        ]) {
            samples.push(value);
        }
    };
    let mut interrupted_matches = 0;
    let mut both_sources = 0;
    let mut site_raid_matches = 0;
    // Connected per-tick income at minute fifteen, grouped by control of the specialist world.
    let mut source_income = [[Vec::new(), Vec::new()], [Vec::new(), Vec::new()]];
    let mut friction = [0u32; 10];
    let mut war = [0u32; 7];
    let mut windows = [0u64; 2];
    let mut analytical = Vec::new();
    let mut finishes = Vec::new();
    let mut wins = vec![0_u32; seats];
    let mut conquests = vec![0_u32; seats];
    let mut totals = vec![[0_u32; 4]; seats];
    let mut isolated = vec![0_u64; seats];
    let mut lost_income = vec![starforge_core::ResourceStockpiles::default(); seats];
    let mut mind = vec![[0u32; 5]; seats];
    let mut stalled = vec![0_u64; seats];
    let mut world_totals = vec![0_u64; seats];
    let mut tier_totals = vec![0_u64; seats];
    println!(
        "Seed, winner, tick, worlds and tier by seat, raids/cuts/repulses/captures by seat, defeat order"
    );
    for seed in first..=last {
        let mut harness =
            starforge_scenarios::spatial_match_with_rivals(seed, full, &personalities[1..])?;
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
            .zip(personalities.iter().copied())
            .collect();
        let mut game = harness.instantiate_session(SessionId::new(1));
        while game.current_tick().0 < if full { 4800 } else { 3600 }
            && game.state().victory == VictoryState::Ongoing
        {
            measure(&game, side, seed, &mut stretches)?;
            if game.current_tick().0.is_multiple_of(20) {
                let frame = game.frame(side, usize::MAX)?;
                material.sample(&frame, &game.config().balance);
                for b in &frame.bodies {
                    for o in [&b.survey, &b.claim, &b.pacify, &b.raid]
                        .into_iter()
                        .flatten()
                        .chain(b.assault.iter().map(|a| &a.expedition))
                        .filter(|o| o.enabled)
                    {
                        windows[0] += 1;
                        windows[1] += u64::from(o.window.is_some());
                    }
                }
                if frame.tick == 900 {
                    for (index, (kind, output)) in [
                        ("gas_giant", frame.income.volatiles),
                        ("asteroid_cluster", frame.income.rare),
                    ]
                    .into_iter()
                    .enumerate()
                    {
                        let held = frame
                            .bodies
                            .iter()
                            .any(|b| b.connected == Some(true) && b.kind == kind);
                        source_income[index][usize::from(held)].push(output);
                    }
                }
            }
            for (i, p) in game.state().players.iter().enumerate() {
                let mut energy = p.economy.total_connected_energy;
                let mut capacity = p.economy.total_connected_datacenter_capacity;
                let mut cut = false;
                for b in
                    game.state().locations.iter().filter(|b| {
                        b.controller == Some(p.player_id) && b.relay_restore_at.is_some()
                    })
                {
                    isolated[i] += 1;
                    lost_income[i].add_assign(&b.economy.extraction_output);
                    energy += b.economy.generated_energy;
                    capacity += b.economy.datacenter_capacity;
                    cut = true;
                }
                if cut
                    && p.training.as_ref().is_some_and(|r| {
                        r.stalled
                            && energy
                                .min(capacity)
                                .saturating_sub(p.throughput.reserved_for_model_upkeep)
                                >= r.required_training_throughput
                            && game
                                .state()
                                .locations
                                .iter()
                                .filter(|l| l.controller == Some(p.player_id))
                                .count()
                                >= game
                                    .config()
                                    .balance
                                    .training(r.target_tier, p.research.models_level)
                                    .minimum_worlds
                    })
                {
                    stalled[i] += 1;
                }
            }
            if let Some((_, label)) = [(200, "200"), (400, "400"), (600, "600"), (800, "800")]
                .into_iter()
                .find(|(t, _)| *t == game.current_tick().0)
            {
                let player = game
                    .state()
                    .players
                    .iter()
                    .find(|p| p.player_id == side)
                    .unwrap();
                sample_stock(label, &player.economy.connected_stockpiles);
                if trace {
                    print_stock(&game, side);
                }
            }
            game.advance_tick();
        }
        for span in &mut stretches {
            span.observe(false, seed, game.current_tick().0);
        }
        let mut counts = vec![[0_u32; 4]; seats];
        let mut order = Vec::new();
        let mut warnings = std::collections::BTreeMap::new();
        for event in game.event_log() {
            use starforge_core::war::WarEvent::*;
            if let Some(id) = event.player_id {
                let n = usize::from(id.0 - 1);
                if let EventKind::War { action, .. } = event.kind {
                    for (i, k) in [
                        AttackLaunched,
                        CapitalLost,
                        StrikeLaunched,
                        StrikeIntercepted,
                        StrikeLanded,
                        IncidentOpened,
                    ]
                    .iter()
                    .enumerate()
                    {
                        seat_counts[n][i] += u32::from(action == *k);
                    }
                }
                if matches!(event.kind, EventKind::PlayerDefeated { .. }) {
                    order.push(id.0);
                    defeats[n] += 1;
                }
            }
            if let EventKind::War { action, .. } = event.kind {
                for (i, k) in [
                    StrikeLaunched,
                    StrikeIntercepted,
                    StrikeLanded,
                    WorldCrippled,
                    WorldDestroyed,
                    IncidentOpened,
                    IncidentResolved,
                    IncidentDefaulted,
                    OccupationStarted,
                    StrikeDisarmed,
                ]
                .into_iter()
                .enumerate()
                {
                    friction[i] += u32::from(action == k);
                }
            }
            match event.kind {
                EventKind::War {
                    action: AttackLaunched,
                    ..
                } => war[0] += 1,
                EventKind::War {
                    action: OrbitLost, ..
                } => war[1] += 1,
                EventKind::War {
                    action: LandingLost,
                    ..
                } => war[2] += 1,
                EventKind::War {
                    action: OccupationBroken,
                    ..
                } => war[3] += 1,
                EventKind::LocationCaptured { .. } => war[4] += 1,
                EventKind::War {
                    action: CapitalLost,
                    ..
                } => war[5] += 1,
                EventKind::CommandCollapseRecovered { player_id }
                    if !game.event_log().iter().any(|e| {
                        e.tick_id == event.tick_id
                            && e.player_id == Some(player_id)
                            && matches!(
                                e.kind,
                                EventKind::War {
                                    action: CapitalRelocated,
                                    ..
                                }
                            )
                    }) =>
                {
                    war[6] += 1
                }
                _ => {}
            }
            match event.kind {
                EventKind::RivalIncoming {
                    location_id,
                    kind: starforge_core::TransitKind::Assault,
                    ..
                } => {
                    warnings.insert(location_id, false);
                }
                EventKind::InfrastructureDevelopmentQueued {
                    location_id,
                    kind: starforge_core::InfrastructureKind::GroundDefenseSite,
                    ..
                } => {
                    if let Some(built) = warnings.get_mut(&location_id) {
                        *built = true;
                    }
                }
                EventKind::LocationCaptured { location_id, .. }
                | EventKind::AssaultRepelled { location_id, .. } => {
                    if warnings.remove(&location_id) == Some(true) {
                        responded[usize::from(matches!(
                            event.kind,
                            EventKind::LocationCaptured { .. }
                        ))] += 1;
                    }
                }
                _ => {}
            }
            let metric = match event.kind {
                EventKind::AgentDeployed { .. } => Some(0),
                EventKind::ResearchProjectCompleted { .. } => Some(1),
                EventKind::AscensionStarted { .. } => Some(2),
                EventKind::AscensionInterrupted { .. } => Some(3),
                EventKind::TrainingRunCompleted { achieved_tier: 5 } => Some(4),
                _ => None,
            };
            if let (Some(k), Some(actor)) = (metric, event.player_id) {
                mind[usize::from(actor.0 - 1)][k] += 1;
            }
            let metric = match event.kind {
                EventKind::TransitDispatched {
                    kind: starforge_core::TransitKind::Raid,
                    ..
                } => Some(0),
                EventKind::RelayCut { .. } => Some(1),
                EventKind::RaidRepelled { .. } => Some(2),
                EventKind::LocationCaptured { .. } => Some(3),
                _ => None,
            };
            if let (Some(metric), Some(actor)) = (metric, event.player_id) {
                let i = usize::from(actor.0 - 1);
                counts[i][metric] += 1;
                totals[i][metric] += 1;
            }
            if event.player_id == Some(side)
                && matches!(
                    event.kind,
                    EventKind::TrainingRunCompleted { achieved_tier: 2 }
                )
            {
                analytical.push(event.tick_id.0);
            }
        }
        let cuts: std::collections::BTreeSet<_> = game
            .event_log()
            .iter()
            .filter_map(|e| {
                if let EventKind::RelayCut { location_id, .. } = e.kind {
                    Some((e.tick_id.0, location_id))
                } else {
                    None
                }
            })
            .collect();
        site_raid_matches += u32::from(game.event_log().iter().any(|e| matches!(e.kind,
            EventKind::AscensionInterrupted {location_id, ..} if cuts.contains(&(e.tick_id.0, location_id)))));
        interrupted_matches += u32::from(
            game.event_log()
                .iter()
                .any(|e| matches!(e.kind, EventKind::AscensionInterrupted { .. })),
        );
        let player = game
            .state()
            .players
            .iter()
            .find(|p| p.player_id == side)
            .unwrap();
        sample_stock("end", &player.economy.connected_stockpiles);
        if trace {
            print_stock(&game, side);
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
                let path = game.victory_path().expect("recorded victory");
                conquests[side] += u32::from(path == "conquest");
                format!("P{} ({path})", winner.0)
            }
            VictoryState::Ongoing => "unfinished".into(),
        };
        if trace && outcome == "unfinished" {
            for p in &game.state().players {
                let f = game.frame(p.player_id, usize::MAX)?;
                println!(
                    "Unfinished seat {} · income {:?} · throughput {} · blockers {:?} · active run {:?}",
                    p.player_id.0,
                    f.income,
                    f.compute.throughput,
                    f.training_option.map(|o| o.blockers),
                    f.training
                );
            }
        }
        println!(
            "{seed} {outcome} {tick} seats {sides:?} conflicts {counts:?} defeat order {order:?}"
        );
    }
    println!(
        "Wins {wins:?} conquest {conquests:?} defeated {defeats:?} unfinished {}",
        count - wins.iter().sum::<u32>()
    );
    println!(
        "Per seat [attacks, capitals lost, launches, interceptions, hits, incidents] {seat_counts:?}"
    );
    println!(
        "Escalation [launched, stopped, landed, crippled, destroyed, incidents, answered, defaults, occupations, disarmed] {friction:?}"
    );
    println!(
        "Battles [attacks launched, orbit repulses, landing repulses, occupations broken, captures, capitals lost, capitals retaken] {war:?}"
    );
    println!(
        "Launch windows {} of {} enabled options",
        windows[1], windows[0]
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
    println!(
        "Matches with an ascension interruption {interrupted_matches}/{count}, including {site_raid_matches} interrupted by a raid on the site"
    );
    for (label, values) in stock_curve {
        let medians = values.map(|mut samples| {
            samples.sort_unstable();
            (f64::from(samples[samples.len() / 2]) + f64::from(samples[(samples.len() - 1) / 2]))
                / 2.0
        });
        println!(
            "P{} median stock at {label} (common/volatiles/rare) {medians:?}",
            side.0
        );
    }
    for (resource, groups) in ["volatiles", "rare"]
        .into_iter()
        .zip(source_income.iter_mut())
    {
        for (source, values) in ["without", "with"].into_iter().zip(groups.iter_mut()) {
            values.sort_unstable();
            if !values.is_empty() {
                let median =
                    (values[values.len() / 2] + values[(values.len() - 1) / 2]) as f64 / 2.0;
                println!(
                    "P{} tick 900 {resource} income {source} its specialist world: median {median} ({} matches)",
                    side.0,
                    values.len()
                );
            }
        }
    }
    println!(
        "20-tick stock samples above 4x an offered next purchase (common/volatiles/rare): {:?} of {}",
        material.above, material.count
    );
    println!(
        "Including the cost to restart an active run or fund the following run: {:?} of {}",
        material.above_planned, material.count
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
    println!(
        "Garrison ordered after assault warning: {} held, {} lost",
        responded[0], responded[1]
    );
    stretches[0].report("No work or useful affordable action");
    stretches[1].report("Training only");
    for side in 0..seats {
        println!(
            "P{} model {} conquest {}  raids launched {} landed {} repelled {}  captures {}",
            side + 1,
            wins[side] - conquests[side],
            conquests[side],
            totals[side][0],
            totals[side][1],
            totals[side][2],
            totals[side][3]
        );
        println!(
            "P{} agents deployed {}, research completed {}, ascensions started/interrupted/completed {}/{}/{}",
            side + 1,
            mind[side][0],
            mind[side][1],
            mind[side][2],
            mind[side][3],
            mind[side][4]
        );
        let withheld = &lost_income[side];
        println!(
            "P{} disruption: {} cut-world ticks, {} training ticks held by cuts, withheld {}/{}/{} materials",
            side + 1,
            isolated[side],
            stalled[side],
            withheld.common_materials,
            withheld.volatiles,
            withheld.rare_materials
        );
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

fn print_stock(game: &GameSession, side: PlayerId) {
    if let Some(p) = game.state().players.iter().find(|p| p.player_id == side) {
        let stock = &p.economy.connected_stockpiles;
        println!(
            "stock t={} {} / {} / {}",
            game.current_tick().0,
            stock.common_materials,
            stock.volatiles,
            stock.rare_materials
        );
    }
}
