use super::*;
use cli::{ExpeditionArgs, FrameArgs, SessionPlayerArgs};
use starforge_core::frame::Command;

fn command_message(order: &Command) -> &'static str {
    match order {
        Command::Raid { .. } => "raid expedition queued",
        Command::Assault { .. } => "assault expedition queued",
        Command::Survey { .. } => "survey expedition queued",
        Command::Claim { .. } => "claim expedition queued",
        Command::SetMining { .. } => "mining focus changed",
        Command::Recycle { .. } => "teardown started",
        Command::StartTraining => "training run started",
        Command::StartResearch { .. } => "research started",
        Command::CancelQueued { .. } => "waiting order removed",
        Command::CancelTraining => "run cancelled",
        Command::CancelResearch { .. } => "research cancelled",
        Command::DeployAgent { .. } => "agent deployed",
        Command::RetireAgent { .. } => "agent retired",
        _ => "order accepted",
    }
}

pub(super) fn queue(
    base: Option<&str>,
    args: SessionPlayerArgs,
    json: &str,
    cancel: bool,
) -> Result<(), DynError> {
    let order = serde_json::from_str(json)?;
    let cmd = if cancel {
        Command::CancelQueued { order }
    } else {
        Command::Queue { order }
    };
    command(base, args, cmd)
}

pub(super) fn command(
    base: Option<&str>,
    args: SessionPlayerArgs,
    command: Command,
) -> Result<(), DynError> {
    let message = command_message(&command);
    if let Some(base) = base {
        let id = parse_session_id_arg(&args.session.session)?;
        let summary: ApiSessionSummary = api_post_json(
            &api_client(),
            &format!("{}/sessions/{}/commands", normalize_api_base(base), id.0),
            &serde_json::json!({"player_id":args.player.0,"command":command}),
        )?;
        println!("{message} at tick {}", summary.current_tick.0);
    } else {
        let mut session = load_session(&args.session.session)?;
        session.issue_frame_command(args.player, command)?;
        save_session(&args.session.session, &session)?;
        println!("{message} at tick {}", session.current_tick().0);
    }
    Ok(())
}

pub(super) fn expedition(
    base: Option<&str>,
    args: ExpeditionArgs,
    order: fn(u32) -> Command,
) -> Result<(), DynError> {
    let target = args.destination;
    if let Some(origin) = args.origin {
        let flight = order(target);
        let kind = flight.dispatch_from(origin).expect("expedition order");
        let message = command_message(&flight);
        if let Some(base) = base {
            cmd_mutate_api(
                base,
                &args.common.session.session,
                args.common.player,
                kind,
                message,
            )
        } else {
            let path = &args.common.session.session;
            let mut session = load_session(path)?;
            session.issue_command_now(args.common.player, kind)?;
            save_session(path, &session)?;
            println!("{message} at tick {}", session.current_tick().0);
            Ok(())
        }
    } else {
        command(base, args.common, order(target))
    }
}

pub(super) fn frame(base: Option<&str>, args: FrameArgs) -> Result<(), DynError> {
    let f = if let Some(base) = base {
        let id = parse_session_id_arg(&args.common.session.session)?;
        api_get_json(
            &api_client(),
            &format!(
                "{}/sessions/{}/frame?player_id={}&events_from={}",
                normalize_api_base(base),
                id.0,
                args.common.player.0,
                args.events_from
            ),
        )?
    } else {
        let session = load_session(&args.common.session.session)?;
        session.frame(args.common.player, args.events_from)?
    };
    if args.json {
        println!("{}", serde_json::to_string(&f)?);
        return Ok(());
    }
    println!(
        "Tick {}    Tier {} {}    Seed {}",
        f.tick, f.model.tier, f.model.tier_name, f.seed
    );
    println!(
        "Energy {}    Datacenter capacity {}    Limiter {}",
        f.compute.energy, f.compute.capacity, f.compute.limiter
    );
    println!(
        "Throughput {}    Upkeep {}    Training {}    Agents {}    Research {}    Free {}",
        f.compute.throughput,
        f.compute.upkeep,
        f.compute.training,
        f.compute.agents,
        f.compute.research,
        f.compute.free
    );
    println!(
        "Common {} (+{})    Volatiles {} (+{})    Rare {} (+{})",
        f.stockpiles.common,
        f.income.common,
        f.stockpiles.volatiles,
        f.income.volatiles,
        f.stockpiles.rare,
        f.income.rare
    );
    for (i, order) in f.queue.iter().enumerate() {
        println!("Waiting #{}  {}", i + 1, serde_json::to_string(order)?);
    }
    for seat in &f.players {
        println!(
            "P{} {} · {} · {} known worlds{}",
            seat.id.0,
            seat.name,
            seat.model.name,
            seat.worlds,
            if seat.defeated {
                " · defeated"
            } else if seat.you {
                " · you"
            } else {
                ""
            }
        );
    }
    let skirmish = f.rival.is_some() || (f.r#match.players == 1 && f.opening.is_none());
    if let Some(rival) = &f.rival {
        println!(
            "Rival {}    {}    worlds held {}    home {}",
            rival.name,
            rival.model.tier_name,
            rival.worlds,
            rival.home.map_or("unknown".into(), |id| format!("#{id}"))
        );
        if let Some(run) = &rival.training {
            print!("Rival training {}", run.target_name);
            if let (Some(progress), Some(required)) = (run.progress_ticks, run.required_ticks) {
                print!(" {progress}/{required} ticks");
            }
            if run.stalled == Some(true) {
                print!(" (stalled)");
            }
            println!();
        }
    }
    if skirmish && let Some(outcome) = &f.r#match.outcome {
        println!(
            "Winner {:?} by {} at tick {}",
            outcome.winner, outcome.path, outcome.tick
        );
    }
    for a in f.agents {
        println!(
            "{} [{}] {} compute. {}",
            a.name,
            if a.suspended {
                "suspended"
            } else if a.active {
                "running"
            } else {
                a.deploy.reason.as_deref().unwrap_or("available")
            },
            a.throughput,
            a.effect
        );
    }
    if let Some(r) = f.research {
        for t in r.tracks {
            println!(
                "{} level {}. {}",
                t.name,
                t.level,
                t.effect.unwrap_or_default()
            );
            for o in t.options {
                println!(
                    "  Level {} ({}c/{}v/{}r, {} ticks, {} compute) {}",
                    o.level,
                    o.cost.common,
                    o.cost.volatiles,
                    o.cost.rare,
                    o.ticks,
                    o.throughput,
                    o.reason.unwrap_or_default()
                );
                println!("  {} [{}] · {}", o.name, o.id, o.effect);
            }
        }
        for p in r.projects {
            println!(
                "Research {} [{}] · {} · {}/{} ticks · {} throughput{}",
                p.name,
                p.technology,
                p.track.name(),
                p.progress_ticks,
                p.required_ticks,
                p.throughput,
                if p.paused { " (paused)" } else { "" }
            );
        }
    }
    for (label, site) in [
        ("Your", f.training.as_ref().and_then(|r| r.site)),
        (
            "Rival",
            f.rival.as_ref().and_then(|r| r.training.as_ref()?.site),
        ),
    ] {
        if let Some(id) = site {
            println!("{label} ascension is channeling on world #{id}");
        }
    }
    for t in &f.transits {
        if let Some(s) = t.strike {
            println!(
                "Strike from #{} to #{} · {} {} warheads · arrives at {}",
                t.origin,
                t.destination,
                s.warheads,
                <&str>::from(s.r#yield),
                t.arrive_tick
            );
        }
    }
    for i in &f.incidents {
        println!(
            "Incident #{} on #{} · {} · {} ticks left. {}",
            i.id, i.body, i.title, i.remaining_ticks, i.text
        );
        for r in &i.responses {
            println!(
                "  {} · {} · {} common / {} volatiles / {} rare",
                r.id, r.effect, r.cost.common, r.cost.volatiles, r.cost.rare
            );
        }
    }
    for b in f.bodies {
        print!("  #{:<2} {:14} {:10} {}", b.id, b.name, b.intel, b.kind);
        if b.destroyed {
            print!("    destroyed");
        }
        if let Some(a) = &b.arsenal {
            print!("    arsenal {}/{} warheads", a.warheads, a.capacity);
            if let Some(n) = a.remaining_ticks {
                print!(" · next in {n} ticks");
            }
        }
        if let Some(s) = &b.local_stock {
            print!(
                "    isolated · local {} common / {} volatiles / {} rare",
                s.common, s.volatiles, s.rare
            );
        }
        if let Some(s) = b.orbital_slots {
            print!("    orbital slots {}/{}", s.used, s.total);
        }
        if let Some(f) = b.forces {
            print!("    {} ships, {} ground forces", f.ships, f.troops);
        }
        if let Some(t) = b.retooling_ticks {
            print!("    mine retooling for {t} ticks");
        }
        if let Some(c) = &b.contest {
            print!("    {:?} {}", c.attacker, c.stage);
            if let Some(e) = &c.engagement {
                print!(
                    " · {} vs {} · next round in {} ticks · {} expected to win in {} ticks",
                    e.attacker.units,
                    e.defender.units,
                    e.next_round_ticks,
                    e.forecast.winner,
                    e.forecast.ticks
                );
            } else if let Some(t) = c.remaining_ticks {
                print!(" · {t} ticks to capture");
            }
        }
        if skirmish {
            if let Some(owner) = b.owner {
                print!("    {owner:?}");
            }
            if b.in_sensor_range {
                print!("    in sensor range");
            }
            if let Some(radius) = b.sensor_radius {
                print!("    sensor radius {radius}");
            }
            if let Some(g) = b.garrison {
                print!("    garrison {g}");
            }
            if let Some(r) = b.relay {
                print!("    relay {}", r.status);
                if let Some(t) = r.restore_ticks {
                    print!(" ({t} ticks left)");
                }
            }
            if let Some(a) = &b.assault {
                print!(
                    "    assault strength {} vs defence {}",
                    a.strength, a.defence
                );
            }
            if let Some(site) = b.site {
                print!("    {}", site.kind);
                if let Some(pct) = site.output_pct {
                    print!(" {pct}%");
                }
            }
        }
        for (action, o) in [
            ("survey", b.survey),
            ("claim", b.claim),
            ("pacify", b.pacify),
            ("raid", b.raid),
            ("assault", b.assault.map(|a| a.expedition)),
        ]
        .into_iter()
        .filter_map(|(action, option)| option.map(|o| (action, o)))
        {
            if skirmish {
                print!("    {action}");
            }
            if let Some(w) = o.window {
                print!(
                    "    best {} ticks after waiting {}",
                    w.best_ticks, w.wait_ticks
                );
            }
            print!("    from #{} in {} ticks", o.origin, o.ticks);
            if skirmish {
                print!(
                    "    {}c/{}v/{}r",
                    o.cost.common, o.cost.volatiles, o.cost.rare
                );
            }
            if let Some(reason) = o.reason {
                print!("    {reason}");
            }
        }
        if let Some(traits) = b.traits {
            print!(
                "    richness {}, energy {}, build {}",
                traits.richness, traits.energy_potential, traits.build_capacity
            );
            if traits.hazard {
                print!("    hazardous");
            }
            if traits.remnant {
                print!("    hostile remnant");
            }
        }
        println!();
        for i in b.infrastructure.unwrap_or_default() {
            print!("      {} L{}", i.kind, i.level);
            if skirmish {
                print!("/{}", i.max_level);
            }
            if let Some(e) = i.effect {
                print!("    {} {} → {}", e.stat, e.current, e.next);
            }
            if let Some(condition) = i.condition.as_deref().filter(|c| *c != "operational") {
                print!(" ({condition})");
            }
            for (action, option) in [("upgrade", i.upgrade), ("repair", i.repair)] {
                if let Some(o) = option {
                    print!(
                        "    {action} {}c/{}v/{}r, {} ticks",
                        o.cost.common, o.cost.volatiles, o.cost.rare, o.ticks
                    );
                    if skirmish && let Some(reason) = o.reason {
                        print!(" ({reason})");
                    }
                }
            }
            if let Some(p) = i.project {
                print!("    {} ({} ticks left)", p.kind, p.remaining_ticks);
            }
            println!();
        }
    }
    for t in f.transits {
        if t.owner == starforge_core::frame::Owner::Rival
            && matches!(t.kind.as_str(), "raid" | "assault")
        {
            print!("Incoming hostile expedition    ");
        } else if skirmish {
            print!("{:?} expedition    ", t.owner);
        }
        println!(
            "{} from #{} to #{} arrives at tick {}",
            t.kind, t.origin, t.destination, t.arrive_tick
        );
    }
    if let Some(o) = f.training_option {
        println!(
            "{} {} needs {} throughput, {} worlds and {} ticks. Setup {}/{}/{}{}. {}",
            o.kind,
            o.target_name,
            o.required_throughput,
            o.required_worlds,
            o.required_ticks,
            o.cost.common,
            o.cost.volatiles,
            o.cost.rare,
            o.site
                .map_or_else(String::new, |site| format!(" at world #{site}")),
            if o.enabled {
                "Ready".into()
            } else {
                o.blockers.join(". ")
            }
        );
    }
    if let Some(run) = f.training {
        println!(
            "Training {}  {}/{} ticks{}",
            run.target_name,
            run.progress_ticks,
            run.required_ticks,
            if run.stalled { " (stalled)" } else { "" }
        );
    }
    if let Some(opening) = f.opening {
        println!(
            "Opening    {}",
            opening
                .current
                .unwrap_or_else(|| "complete".into())
                .replace('_', " ")
        );
    }
    for e in f.events {
        println!("[{}] {}", e.tick, e.text);
    }
    Ok(())
}
