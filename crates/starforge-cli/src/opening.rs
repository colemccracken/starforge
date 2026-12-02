use super::*;
use cli::{ExpeditionArgs, FrameArgs, SessionPlayerArgs};
use starforge_core::frame::Command;

fn command_message(order: &Command) -> &'static str {
    match order {
        Command::Raid { .. } => "raid expedition queued",
        Command::Assault { .. } => "assault expedition queued",
        Command::Survey { .. } => "survey expedition queued",
        Command::Claim { .. } => "claim expedition queued",
        _ => "training run started",
    }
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
        "Throughput {}    Upkeep {}    Training {}    Free {}",
        f.compute.throughput, f.compute.upkeep, f.compute.training, f.compute.free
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
    let skirmish = f.rival.is_some();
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
                if run.stalled == Some(true) {
                    print!(" (stalled)");
                }
            }
            println!();
        }
        if let Some(outcome) = &f.r#match.outcome {
            println!(
                "Winner {:?} by {} at tick {}",
                outcome.winner, outcome.path, outcome.tick
            );
        }
    }
    for b in f.bodies {
        print!("  #{:<2} {:14} {:10} {}", b.id, b.name, b.intel, b.kind);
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
            "Training {} needs {} throughput, {} worlds and {} ticks. {}",
            o.target_name,
            o.required_throughput,
            o.required_worlds,
            o.required_ticks,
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
