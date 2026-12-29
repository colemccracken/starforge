//! Skirmish personalities issue ordinary orders using only their own player frame.
use crate::{
    InfrastructureKind,
    config::BotTuning,
    frame::{Body, Command, ExpeditionOption, Frame, Infra, Resources},
    infrastructure_family_kinds,
};
use std::{cmp::Reverse, num::NonZeroU32};

pub fn decide(frame: &Frame, reaction_ticks: NonZeroU32) -> Option<Command> {
    decide_with(frame, BotTuning::easy(reaction_ticks))
}

pub fn decide_with(frame: &Frame, tuning: BotTuning) -> Option<Command> {
    if frame.r#match.outcome.is_some()
        || !frame
            .tick
            .is_multiple_of(u64::from(tuning.reaction_ticks.get()))
    {
        return None;
    }
    let order = choose_order(frame, tuning)
        .or_else(|| mining_order(frame))
        .or_else(|| shortage_exchange(frame))?;
    if let Command::Raid { target }
    | Command::Assault { target }
    | Command::SendFleet { target, .. } = order
        && let Some(b) = frame
            .bodies
            .iter()
            .find(|b| b.id == target && b.owner == Some(crate::frame::Owner::Rival))
        && b.defence.is_none()
        && frame.bodies.iter().any(|home| home.units.is_some())
    {
        return b
            .survey
            .as_ref()
            .filter(|o| o.enabled)
            .map(|_| Command::Survey { target });
    }
    Some(order)
}

// During a saving interval, reassign a mine if it brings the next training bill closer.
fn mining_order(f: &Frame) -> Option<Command> {
    use crate::session::exchange::Material;
    // Let the last reassignment come online before quoting another mine.
    if f.bodies.iter().any(|b| b.retooling_ticks.is_some()) {
        return None;
    }
    let cost = &f.training_option.as_ref()?.cost;
    let wait = |income: &Resources| {
        Material::ALL
            .into_iter()
            .map(|m| {
                let short = m.units(cost).saturating_sub(m.units(&f.stockpiles));
                if short == 0 {
                    0
                } else {
                    short.checked_div(m.units(income)).unwrap_or(u32::MAX)
                }
            })
            .max()
            .unwrap_or(0)
    };
    let mut best = wait(&f.income);
    let mut choice = None;
    for b in f.bodies.iter().filter(|b| b.connected == Some(true)) {
        let Some(options) = &b.mining else { continue };
        let Some(active) = options.iter().find(|o| o.active) else {
            continue;
        };
        for o in options.iter().filter(|o| o.enabled) {
            let income = Resources {
                common: f.income.common - active.income.common + o.income.common,
                volatiles: f.income.volatiles - active.income.volatiles + o.income.volatiles,
                rare: f.income.rare - active.income.rare + o.income.rare,
            };
            let ticks = wait(&income);
            // Budget the full shutdown plus a margin for spending before training.
            let saving_threshold = o.retool_ticks.saturating_mul(4).max(3);
            let payback = ticks.saturating_add(o.retool_ticks);
            if payback.saturating_add(saving_threshold) < wait(&f.income) && payback < best {
                best = payback;
                choice = Some(Command::SetMining {
                    body: b.id,
                    material: o.material,
                });
            }
        }
    }
    choice
}

// Buy only the missing component of a productive order, when extraction cannot supply it.
// Preserve the materials needed for that same order after paying the exchange.
pub fn shortage_exchange(f: &Frame) -> Option<Command> {
    let offers = f.exchange.as_ref()?;
    if f.training.as_ref().is_some_and(|r| !r.stalled)
        || f.bodies.iter().any(|b| {
            b.infrastructure
                .iter()
                .flatten()
                .any(|i| i.project.is_some())
        })
    {
        return None;
    }
    let limiter = if f.compute.capacity <= f.compute.energy {
        "datacenter"
    } else {
        "energy_producer"
    };
    let costs = f
        .training_option
        .iter()
        .filter(|o| o.blockers.iter().all(|s| s.starts_with("Not enough")))
        .map(|o| &o.cost)
        .chain(
            f.bodies
                .iter()
                .filter(|b| b.connected == Some(true))
                .flat_map(|b| b.infrastructure.iter().flatten())
                .filter(|i| i.kind == limiter || i.kind == "mining_site")
                .filter_map(|i| i.upgrade.as_ref())
                .filter(|o| {
                    o.reason
                        .as_ref()
                        .is_some_and(|s| s.starts_with("Not enough"))
                })
                .map(|o| &o.cost),
        );
    for cost in costs {
        if let Some((o, amount)) = offers
            .iter()
            .filter(|o| o.enabled && o.get.units(&f.income) == 0)
            .filter_map(|o| {
                let amount = o.get.units(cost).saturating_sub(o.get.units(&f.stockpiles));
                let spare = o
                    .give
                    .units(&f.stockpiles)
                    .saturating_sub(o.give.units(cost));
                (amount > 0 && spare / o.rate >= amount && amount <= o.max).then_some((o, amount))
            })
            .max_by_key(|(o, _)| o.give.units(&f.stockpiles))
        {
            return Some(Command::Exchange {
                give: o.give,
                get: o.get,
                amount,
            });
        }
    }
    None
}

fn choose_order(frame: &Frame, tuning: BotTuning) -> Option<Command> {
    if let Some(i) = frame.incidents.iter().find(|i| i.agent_note.is_none()) {
        let r = i.responses.iter().find(|r| r.enabled)?;
        return Some(Command::RespondIncident {
            incident: i.id,
            response: r.id.clone(),
        });
    }
    if (frame.players.len() > 2 || tuning.aggressive)
        && tuning.defend_contacts
        && let Some(order) = campaign_target(frame, tuning.aggressive)
    {
        return Some(order);
    }
    if tuning.defend_contacts
        && frame.model.tier >= 2
        && frame.training_option.as_ref().is_some_and(|o| o.enabled)
    {
        return Some(Command::StartTraining);
    }
    if let Some(order) = emergency_order(frame, tuning) {
        return Some(order);
    }
    let war = frame.bodies.iter().any(|b| b.units.is_some());
    if war
        && tuning.defend_contacts
        && tuning.allocation.prioritizes_training()
        && frame.model.tier >= 2
        && frame.training_option.as_ref().is_some_and(|o| o.enabled)
    {
        return Some(Command::StartTraining);
    }
    if war
        && tuning.defend_contacts
        && !tuning.aggressive
        && let Some(home) = developed_base(frame)
        && frame
            .events
            .iter()
            .rev()
            .find(|e| {
                e.body == Some(home.id)
                    && matches!(
                        e.kind.as_str(),
                        "rival_incoming" | "fleet_arrived" | "raid_arrived"
                    )
            })
            .is_some_and(|e| {
                e.kind == "rival_incoming"
                    && e.text
                        .ends_with(&format!(" fleet approaching {}.", home.name))
                    && frame.tick - e.tick < 200
            })
        && home.contest.is_none()
    {
        let infra = home.infrastructure.as_ref()?;
        let lattice = infra.iter().find(|i| i.kind == "defense_lattice")?;
        let ground = infra.iter().find(|i| i.kind == "military_works")?;
        let fort = if lattice.level < 3 {
            lattice
        } else if home.garrison.unwrap_or(0) < 60 {
            ground
        } else {
            lattice
        };
        if let Some(o) = &fort.upgrade
            && fort.project.is_none()
            && (fort.level < 3 || fort.kind == "military_works" && home.garrison.unwrap_or(0) < 60)
        {
            if o.enabled {
                return Some(Command::Upgrade {
                    body: home.id,
                    infra: if fort.kind == "defense_lattice" {
                        InfrastructureKind::DefenseLattice
                    } else {
                        InfrastructureKind::MilitaryWorks
                    },
                });
            }
            if o.reason
                .as_ref()
                .is_some_and(|r| r.starts_with("Not enough"))
            {
                return None;
            }
        }
    }
    if frame.r#match.mode == crate::frame::MatchMode::Full
        && frame.model.tier >= 2
        && frame.tick >= 750
        && frame.income.rare < 7
        && frame.stockpiles.rare < 1000
    {
        if let Some(c) = upgrade(
            productive_mine(frame)
                .into_iter()
                .flat_map(|b| b.infrastructure.iter().flatten().map(move |i| (b, i))),
            InfrastructureKind::MiningSite,
        ) {
            return Some(c);
        }
        if let Some(c) = mine_to_fund(
            frame,
            &Resources {
                common: 0,
                volatiles: 0,
                rare: 1450,
            },
        ) {
            return Some(c);
        }
    }
    let saving_run = frame.training_option.as_ref().is_some_and(|o| {
        o.target_tier >= 3
            && o.blockers
                .iter()
                .all(|s| s.starts_with("Not enough ") || s.contains("more throughput"))
            && frame.compute.throughput - frame.compute.upkeep >= o.required_throughput
    });
    let sustained = frame
        .events
        .iter()
        .any(|e| matches!(e.kind.as_str(), "orbit_lost" | "orbit_won"));
    let failed_campaign = frame
        .events
        .iter()
        .filter(|e| {
            e.actor == Some(crate::frame::Owner::You)
                && matches!(e.kind.as_str(), "orbit_lost" | "landing_lost")
        })
        .count()
        >= 2;
    let rebuilding = tuning.aggressive
        && sustained
        && frame.training.is_none()
        && (failed_campaign
            || frame.model.tier >= 3
            || frame
                .events
                .iter()
                .any(|e| matches!(e.kind.as_str(), "occupation_broken" | "siege_withdrawn")));
    if war
        && !rebuilding
        && (!failed_campaign
            || frame.training.is_some()
            || frame
                .tick
                .is_multiple_of(u64::from(tuning.reaction_ticks.get()) * 5))
        && (!saving_run
            && (!sustained
                || frame
                    .tick
                    .is_multiple_of(2 * u64::from(tuning.reaction_ticks.get()))))
        && let Some(order) = military_order(frame, tuning)
    {
        return Some(order);
    }
    let families = || {
        frame.bodies.iter().flat_map(|body| {
            body.infrastructure
                .iter()
                .flatten()
                .map(move |infra| (body, infra))
        })
    };

    if let Some((body, infra)) = families().find(|(_, i)| {
        i.condition.as_deref() == Some("offline")
            && i.repair.as_ref().is_some_and(|o| {
                o.enabled
                    && (o.ticks > 0
                        || tuning.defend_contacts
                        || frame.research.is_none()
                        || frame.stockpiles.common > o.cost.common * 8)
            })
    }) {
        let kind = infrastructure_family_kinds()
            .iter()
            .find(|k| <&str>::from(*k) == infra.kind)?;
        return Some(Command::Repair {
            body: body.id,
            infra: kind.clone(),
        });
    }
    if frame.training.as_ref().is_some_and(|r| r.target_tier == 2)
        && frame.research.is_some()
        && frame.bodies.iter().filter(|b| b.intel == "owned").count() >= 3
        && let Some(mine) = productive_mine(frame)
        && mine.infrastructure.iter().flatten().any(|i| {
            i.kind == "mining_site" && i.level < 3 && i.upgrade.as_ref().is_some_and(|o| o.enabled)
        })
    {
        return Some(Command::Upgrade {
            body: mine.id,
            infra: InfrastructureKind::MiningSite,
        });
    }
    if tuning.defend_contacts
        && let Some(site) = frame.training.as_ref().and_then(|r| r.site)
        && frame
            .events
            .iter()
            .any(|e| e.kind == "ascension_interrupted" && e.body == Some(site))
        && let Some(body) = frame.bodies.iter().find(|b| b.id == site)
        && body.connected == Some(true)
        && let Some(order) = upgrade(
            body.infrastructure.iter().flatten().map(|i| (body, i)),
            InfrastructureKind::MilitaryWorks,
        )
    {
        return Some(order);
    }
    if frame.model.tier >= 2
        && tuning.defend_contacts
        && tuning.allocation.prioritizes_training()
        && frame.training_option.as_ref().is_some_and(|o| o.enabled)
    {
        return Some(Command::StartTraining);
    }
    if war
        && frame.model.tier >= 2
        && frame.training_option.as_ref().is_some_and(|o| {
            o.blockers
                .iter()
                .any(|s| s.contains("connected datacenter"))
        })
        && let Some(order) = upgrade(
            families().filter(|(b, _)| b.connected == Some(true)),
            InfrastructureKind::Datacenter,
        )
    {
        return Some(order);
    }
    if war
        && tuning.defend_contacts
        && !tuning.aggressive
        && frame.model.tier >= 2
        && frame.rival.as_ref().is_some_and(|r| r.model.tier >= 2)
        && frame.stockpiles.common >= 750
        && let Some(b) = frame.bodies.iter().find(|b| {
            b.intel == "owned"
                && b.infrastructure.iter().flatten().any(|i| {
                    i.kind == "defense_lattice"
                        && i.level == BASE_LATTICE_LEVEL
                        && i.upgrade.as_ref().is_some_and(|o| o.enabled)
                })
        })
    {
        return Some(Command::Upgrade {
            body: b.id,
            infra: InfrastructureKind::DefenseLattice,
        });
    }
    if let Some(order) = mind_order(frame, tuning) {
        return Some(order);
    }
    if frame.research.is_some()
        && let Some(o) = &frame.training_option
        && o.owned_worlds >= o.required_worlds
        && o.available_throughput >= o.required_throughput
        && o.blockers.iter().all(|s| s.starts_with("Not enough "))
    {
        if o.enabled {
            return Some(Command::StartTraining);
        }
        return if tuning.defend_contacts || frame.tick >= 1350 {
            mine_to_fund(frame, &o.cost)
        } else {
            None
        };
    }
    if frame.model.tier == 4
        && frame
            .training_option
            .as_ref()
            .is_some_and(|o| o.site.is_none())
        && families().any(|(_, i)| {
            i.kind == "ascension_complex"
                && i.upgrade.as_ref().is_some_and(|o| {
                    o.reason
                        .as_ref()
                        .is_some_and(|s| s.starts_with("Not enough"))
                })
        })
    {
        return None;
    }
    if !war && let Some(order) = conflict_order(frame, tuning) {
        return Some(order);
    }
    if frame.training_option.as_ref().is_some_and(|o| o.enabled) {
        return Some(Command::StartTraining);
    }

    // Once the reservation is covered, the outstanding limiter is territory.
    let requirement = frame
        .training_option
        .as_ref()
        .map(|o| o.required_throughput)
        .or_else(|| {
            frame.training.as_ref().map(|r| {
                let reserve = if war && tuning.defend_contacts && r.target_tier >= 3 {
                    frame
                        .bodies
                        .iter()
                        .filter(|b| b.connected == Some(true))
                        .filter_map(|b| b.output.as_ref())
                        .map(|o| {
                            if frame.compute.energy <= frame.compute.capacity {
                                o.energy
                            } else {
                                o.capacity
                            }
                        })
                        .max()
                        .unwrap_or(0)
                } else {
                    0
                };
                r.required_throughput.saturating_add(reserve)
            })
        });
    let owns = |kind: &str| {
        frame
            .bodies
            .iter()
            .any(|b| b.intel == "owned" && b.kind == kind)
    };
    let needs_gas = !owns("gas_giant");
    let needs_rare = !owns("asteroid_cluster");
    let mut saving = false;
    if requirement.is_some_and(|needed| frame.compute.free + frame.compute.training < needed) {
        let family = if frame.compute.energy < frame.compute.capacity {
            InfrastructureKind::EnergyProducer
        } else {
            InfrastructureKind::Datacenter
        };
        // Repairing a degraded contributor can restore the limiter sooner
        // than building a new level, particularly on a hazardous world.
        if let Some((body, _)) = families().find(|(b, i)| {
            b.connected == Some(true)
                && i.kind == <&str>::from(&family)
                && i.condition.as_deref() == Some("degraded")
                && i.repair.as_ref().is_some_and(|o| o.enabled)
        }) {
            return Some(Command::Repair {
                body: body.id,
                infra: family,
            });
        }
        if war
            && family == InfrastructureKind::Datacenter
            && let Some((b, i)) = families()
                .filter(|(b, i)| {
                    b.connected == Some(true)
                        && matches!(i.kind.as_str(), "compute_platform" | "datacenter")
                        && i.upgrade.as_ref().is_some_and(|o| o.enabled)
                        && i.effect.as_ref().is_some_and(|e| e.next > e.current)
                })
                .max_by_key(|(b, i)| {
                    let u = i.upgrade.as_ref().unwrap();
                    let e = i.effect.as_ref().unwrap();
                    (
                        (e.next - e.current) * 1000
                            / (1 + u.cost.common + u.cost.rare + u.cost.volatiles),
                        Reverse(b.id),
                    )
                })
        {
            return Some(Command::Upgrade {
                body: b.id,
                infra: if i.kind == "compute_platform" {
                    InfrastructureKind::ComputePlatform
                } else {
                    family
                },
            });
        }
        if let Some(order) = upgrade(families(), family.clone()) {
            return Some(order);
        }
        // Once surface generators reach the age or terrain cap, use a berth.
        if war
            && family == InfrastructureKind::EnergyProducer
            && let Some(order) = upgrade(
                families().filter(|(b, _)| b.connected == Some(true)),
                InfrastructureKind::SolarArray,
            )
        {
            return Some(order);
        }
        saving = tuning.save_ticks > 0
            && families().any(|(_, i)| {
                i.kind == <&str>::from(&family)
                    && i.project.is_none()
                    && i.upgrade.as_ref().is_some_and(|o| {
                        o.reason
                            .as_ref()
                            .is_none_or(|s| s.starts_with("Not enough"))
                            && can_save(frame, &o.cost, tuning.save_ticks)
                    })
            });
    }

    let timely = |o: &ExpeditionOption| {
        o.window
            .as_ref()
            .is_none_or(|w| w.wait_ticks > tuning.window_patience)
    };
    let scarce = |body: &Body| {
        (needs_gas && body.kind == "gas_giant") || (needs_rare && body.kind == "asteroid_cluster")
    };
    let best = frame
        .bodies
        .iter()
        .filter_map(|b| {
            let claim = b.claim.as_ref().filter(|o| o.enabled);
            let pacify = b
                .pacify
                .as_ref()
                .filter(|o| o.enabled && tuning.array_bonus > 0);
            let option = claim.or(pacify)?;
            if !timely(option) || (saving && !scarce(b)) {
                return None;
            }
            let traits = b.traits.as_ref()?;
            let good_traits = [
                &traits.richness,
                &traits.energy_potential,
                &traits.build_capacity,
            ]
            .iter()
            .filter(|value| value.as_str() == "high")
            .count() as i64;
            let array = b.site.as_ref().is_some_and(|s| s.kind == "dormant_array");
            // Clearing the remnant takes a flight before the colony can launch.
            let travel = i64::from(option.ticks) * if claim.is_some() { 1 } else { 2 };
            let score = i64::from(tuning.scarce_bonus) * i64::from(scarce(b))
                + i64::from(tuning.trait_bonus) * good_traits
                + i64::from(tuning.array_bonus) * i64::from(array)
                - travel;
            Some((Reverse(score), b.id, claim.is_none()))
        })
        .min();
    if let Some((_, target, pacify)) = best {
        return Some(if pacify {
            Command::Pacify { target }
        } else {
            Command::Claim { target }
        });
    }
    let established = frame.bodies.iter().filter(|b| b.intel == "owned").count() >= 2;
    if let Some((_, _, target)) = frame
        .bodies
        .iter()
        .filter(|b| b.intel != "surveyed")
        .filter_map(|b| {
            b.survey
                .as_ref()
                .filter(|o| o.enabled && timely(o))
                .map(|o| {
                    let bonus = if established && scarce(b) {
                        tuning.survey_bonus
                    } else {
                        0
                    };
                    (i64::from(o.ticks) - i64::from(bonus), o.ticks, b.id)
                })
        })
        .min()
    {
        return Some(Command::Survey { target });
    }
    if let Some(o) = &frame.training_option
        && frame.compute.free >= o.required_throughput
        && o.owned_worlds >= o.required_worlds
        && (!o.enabled && can_save(frame, &o.cost, 60))
    {
        return None;
    }
    if saving {
        return None;
    }
    if tuning.defend_contacts
        && frame.research.is_some()
        && frame.training_option.as_ref().is_some_and(|o| {
            !o.enabled
                && frame
                    .compute
                    .throughput
                    .saturating_sub(frame.compute.upkeep)
                    < o.required_throughput
        })
        && frame.bodies.iter().all(|b| {
            ![&b.claim, &b.pacify, &b.survey]
                .iter()
                .any(|o| o.as_ref().is_some_and(|o| o.enabled))
        })
        && frame.transits.iter().all(|t| {
            t.owner != crate::frame::Owner::You
                || !matches!(t.kind.as_str(), "survey" | "claim" | "pacify")
        })
        && families().all(|(b, i)| {
            b.connected != Some(true)
                || i.kind
                    != if frame.compute.energy < frame.compute.capacity {
                        "energy_producer"
                    } else {
                        "datacenter"
                    }
                || (i.level >= i.max_level && i.project.is_none())
        })
        && !war
        && let Some(order) = conquest_order(frame)
    {
        return Some(order);
    }
    if tuning.training_buffer > 0 {
        // Keep the final reservation running through wear or a furnace downswing.
        if frame
            .training
            .as_ref()
            .is_some_and(|r| r.target_tier == frame.r#match.winning_tier)
        {
            if let Some((body, i)) =
                families().find(|(_, i)| i.repair.as_ref().is_some_and(|o| o.enabled))
            {
                let infra = infrastructure_family_kinds()
                    .iter()
                    .find(|k| <&str>::from(*k) == i.kind)?;
                return Some(Command::Repair {
                    body: body.id,
                    infra: infra.clone(),
                });
            }
            if frame.compute.free < tuning.training_buffer
                && let Some(order) = upgrade(
                    families(),
                    if frame.compute.energy < frame.compute.capacity {
                        InfrastructureKind::EnergyProducer
                    } else {
                        InfrastructureKind::Datacenter
                    },
                )
            {
                return Some(order);
            }
            if frame.bodies.iter().all(|b| b.garrison.is_none()) {
                return None;
            }
            // Invest the reserve while training. New colonies and repairs still take priority.
            if let Some(order) = upgrade(families(), InfrastructureKind::MilitaryWorks) {
                return Some(order);
            }
        }
    }
    if frame.training.as_ref().is_some_and(|r| r.target_tier >= 4) {
        let limiter = if frame.compute.capacity <= frame.compute.energy {
            InfrastructureKind::Datacenter
        } else {
            InfrastructureKind::EnergyProducer
        };
        if let Some(order) = upgrade(families(), limiter)
            .or_else(|| upgrade(families(), InfrastructureKind::MilitaryWorks))
        {
            return Some(order);
        }
    }
    upgrade(
        families().filter(|(_, i)| {
            frame.research.is_none()
                || i.effect.as_ref().is_some_and(|e| {
                    let (stock, income, reserve) = match e.stat.as_str() {
                        "volatiles" => (frame.stockpiles.volatiles, frame.income.volatiles, 1000),
                        "rare" => (frame.stockpiles.rare, frame.income.rare, 1100),
                        _ => (frame.stockpiles.common, frame.income.common, 1700),
                    };
                    e.next > e.current && stock.saturating_add(income.saturating_mul(90)) < reserve
                })
        }),
        InfrastructureKind::MiningSite,
    )
}

fn campaign_target(f: &Frame, aggressive: bool) -> Option<Command> {
    let leader = f.rival.as_ref()?;
    if let Some(run) = leader
        .training
        .as_ref()
        .filter(|r| r.target_tier == f.r#match.winning_tier && r.stalled == Some(false))
        && !f
            .transits
            .iter()
            .any(|t| t.owner_id == f.you && t.kind == "raid")
        && let Some(announcement) = f.events.iter().rev().find(|e| {
            e.actor_id == Some(leader.id)
                && matches!(
                    e.kind.as_str(),
                    "rival_training_started" | "rival_ascension_started"
                )
        })
        && !f
            .events
            .iter()
            .rev()
            .take_while(|e| e.index > announcement.index)
            .any(|e| e.actor_id == Some(f.you) && e.kind == "raid_launched")
        && let Some((target, _)) = f
            .bodies
            .iter()
            .filter(|b| {
                b.owner_id == Some(leader.id)
                    && b.feeds_rival_compute == Some(true)
                    && b.relay.as_ref().is_some_and(|r| r.status == "online")
            })
            .filter_map(|b| Some((b, b.raid.as_ref()?)))
            .filter(|(_, o)| o.enabled && o.strength.zip(o.defence).is_some_and(|(a, d)| a > d))
            .min_by_key(|(b, o)| (Some(b.id) != run.site, o.ticks))
    {
        return Some(Command::Raid { target: target.id });
    }
    // One committed fleet need not delay a viable campaign from a second base.
    if !aggressive {
        return None;
    }
    f.bodies
        .iter()
        .filter(|b| {
            b.contest.is_none()
                && !f
                    .transits
                    .iter()
                    .any(|t| t.owner_id == f.you && t.kind == "fleet" && t.destination == b.id)
        })
        .filter_map(|b| Some((b, b.assault.as_ref()?)))
        .filter(|(_, a)| {
            a.expedition.enabled
                && a.forecast
                    .as_ref()
                    .is_some_and(|q| q.result == crate::war::ResultStage::Occupation)
        })
        .min_by_key(|(b, a)| {
            (
                !known_enemy_home(f, b),
                Reverse(development(b)),
                a.expedition.ticks,
                a.defence,
                b.id,
            )
        })
        .map(|(b, _)| Command::Assault { target: b.id })
        .or_else(|| regroup_for_landing(f))
}

fn known_enemy_home(f: &Frame, b: &Body) -> bool {
    f.players
        .iter()
        .any(|p| Some(p.id) == b.owner_id && !p.you && p.home == Some(b.id))
}

// Against a sovereign's homeworld a successful orbit fight can strand all
// carriers away from their marines. Bring a reserve to the staging world first.
fn regroup_for_landing(f: &Frame) -> Option<Command> {
    use crate::{frame::Owner, war::ResultStage};
    if f.transits
        .iter()
        .any(|t| t.owner == Owner::You && t.kind == "fleet")
    {
        return None;
    }
    let safe = |b: &Body| {
        b.owner == Some(Owner::You)
            && b.contest.is_none()
            && !f
                .transits
                .iter()
                .any(|t| t.owner == Owner::Rival && t.kind == "fleet" && t.destination == b.id)
    };
    for target in &f.bodies {
        if target.contest.is_some() || !known_enemy_home(f, target) {
            continue;
        }
        let Some(a) = target.assault.as_ref().filter(|a| a.expedition.enabled) else {
            continue;
        };
        let Some(plan) = a
            .forecast
            .as_ref()
            .filter(|q| q.result == ResultStage::RepelledOnSurface)
        else {
            continue;
        };
        let Some(surface) = &plan.surface else {
            continue;
        };
        let Some(troops) = a.forces.map(|f| f.troops).filter(|t| *t > 0) else {
            continue;
        };
        let origin = a.expedition.origin;
        if !f.bodies.iter().any(|b| b.id == origin && safe(b)) {
            continue;
        }
        let unit = surface.attack / troops;
        let needed = (surface.defence / unit.max(1))
            .saturating_add(1)
            .saturating_sub(troops);
        if let Some(b) = f
            .bodies
            .iter()
            .filter(|b| b.id != origin && safe(b))
            .filter(|b| b.forces.is_some_and(|v| v.ships > 0 && v.troops >= needed))
            .min_by_key(|b| b.id)
        {
            return Some(Command::SendFleet {
                origin: b.id,
                target: origin,
                ships: 1,
                troops: needed,
            });
        }
    }
    None
}

fn research_order(f: &Frame, tuning: BotTuning, track: crate::mind::Track) -> Option<Command> {
    let research = f.research.as_ref()?;
    let row = research.tracks.iter().find(|t| t.kind == track)?;
    // This plan invests in unlocking ages. Save the budget if a project
    // already underway will unlock the same age.
    let next = row.next.as_ref().filter(|n| n.level > row.level)?;
    if research
        .projects
        .iter()
        .any(|p| p.track == track && p.target_level == next.level)
    {
        return None;
    }
    let buffer = if research.projects.is_empty() {
        0
    } else {
        tuning.training_buffer
    };
    if !next.enabled || f.compute.free.saturating_sub(next.throughput) < buffer {
        return None;
    }

    // Pick an alternative when it addresses an observable constraint or supports
    // an existing investment. Saved campaigns can have just one project.
    use crate::mind::Track::*;
    let alternative = track.technology_id(next.level, true);
    let technology = row
        .options
        .iter()
        .find(|o| o.id == alternative && o.enabled)
        .filter(|_| match (track, next.level) {
            (Economy, 3) => f.income.rare == 0 && f.income.common > 0,
            (Training, 2) => f
                .training_option
                .as_ref()
                .is_some_and(|o| f.training.is_none() && f.compute.free < o.required_throughput),
            (Training, 3) => f.training_option.as_ref().is_some_and(|o| {
                f.training.is_none()
                    && f.stockpiles.rare.saturating_sub(next.cost.rare) < o.cost.rare
            }),
            (Inference, 3) => f.bodies.iter().any(|body| {
                let built = |kind| {
                    body.infrastructure
                        .iter()
                        .flatten()
                        .any(|i| i.kind == kind && i.level > 0)
                };
                body.connected == Some(true) && built("solar_array") && built("compute_platform")
            }),
            (Defense, 3) => {
                !f.incidents.is_empty()
                    || f.bodies.iter().any(|body| {
                        body.owner == Some(crate::frame::Owner::You) && body.disconnected
                    })
            }
            (Military, 4) => {
                tuning.aggressive
                    && f.bodies
                        .iter()
                        .any(|body| body.arsenal.as_ref().is_some_and(|a| a.warheads > 0))
            }
            _ => false,
        })
        .map(|choice| choice.id.clone());
    Some(Command::StartResearch { track, technology })
}

fn mind_order(f: &Frame, tuning: BotTuning) -> Option<Command> {
    use crate::{
        config::Allocation,
        mind::{AgentKind::*, Track::*},
    };
    let research = f.research.as_ref()?;
    if f.model.tier < 2 {
        return None;
    }
    if f.model.tier == 4
        && f.training.is_none()
        && f.training_option.as_ref().is_some_and(|o| o.site.is_none())
    {
        let sites = || {
            f.bodies
                .iter()
                .filter(|b| b.connected == Some(true))
                .flat_map(|b| b.infrastructure.iter().flatten().map(move |i| (b, i)))
        };
        if let Some(order) = upgrade(sites(), InfrastructureKind::AscensionComplex) {
            return Some(order);
        }
        // Strategic no longer guarantees a datacenter large enough for the complex.
        // Concentrate construction at one eligible site even with ample free compute.
        if sites()
            .filter(|(_, i)| i.kind == "ascension_complex")
            .all(|(_, i)| {
                i.level == 0
                    && i.project.is_none()
                    && i.upgrade
                        .as_ref()
                        .and_then(|o| o.reason.as_ref())
                        .is_some_and(|r| r.starts_with("Reach Transcendent"))
            })
            && let Some((b, _)) = sites()
                .filter(|(_, i)| {
                    i.kind == "datacenter" && i.upgrade.as_ref().is_some_and(|o| o.enabled)
                })
                .max_by_key(|(b, i)| (i.max_level, i.level, b.is_home, Reverse(b.id)))
        {
            return Some(Command::Upgrade {
                body: b.id,
                infra: InfrastructureKind::Datacenter,
            });
        }
    }
    let standard = tuning.defend_contacts;
    let home = developed_base(f)?;
    if standard
        && let Some(mine) = home
            .infrastructure
            .iter()
            .flatten()
            .find(|i| i.kind == "mining_site")
        && mine.level < 3
        && (f.income.rare < 4 || f.income.volatiles < 5 || f.income.common < 16)
        && mine.upgrade.as_ref().is_some_and(|o| o.enabled)
    {
        return Some(Command::Upgrade {
            body: home.id,
            infra: InfrastructureKind::MiningSite,
        });
    }
    let near_run = f.training_option.as_ref().is_some_and(|o| {
        o.target_tier >= 3
            && f.compute.throughput - f.compute.upkeep >= o.required_throughput
            && o.owned_worlds >= o.required_worlds
    });
    let deploy = |role| {
        if tuning.allocation == Allocation::NoAgents
            || near_run && tuning.allocation.prioritizes_training()
        {
            return None;
        }
        f.agents
            .iter()
            .find(|a| a.kind == role && a.deploy.enabled)
            .map(|a| Command::DeployAgent { agent: a.kind })
    };
    let start = |track| {
        if tuning.allocation == Allocation::NoResearch {
            return None;
        }
        research_order(f, tuning, track)
    };
    match tuning.allocation {
        Allocation::TrainingOnly => return None,
        Allocation::AgentsFirst => {
            if let Some(a) = f.agents.iter().find(|a| a.deploy.enabled) {
                return deploy(a.kind);
            }
        }
        Allocation::ResearchFirst => {
            if let Some(order) = research.tracks.iter().find_map(|t| start(t.kind)) {
                return Some(order);
            }
        }
        _ => {}
    }
    if f.training_option.as_ref().is_some_and(|o| o.enabled) {
        return Some(Command::StartTraining);
    }
    if (standard || f.tick >= 1350)
        && let Some(o) = &f.training_option
        && o.target_tier >= 3
        && f.compute.free + f.compute.agents >= o.required_throughput
        && o.owned_worlds >= o.required_worlds
        && o.blockers
            .iter()
            .all(|s| s.contains("throughput") || (standard && s.starts_with("Not enough")))
        && f.compute.free < o.required_throughput
        && tuning.allocation.prioritizes_training()
        && let Some(a) = f.agents.iter().rev().find(|a| a.active)
    {
        return Some(Command::RetireAgent { agent: a.kind });
    }
    let margin = f
        .training_option
        .as_ref()
        .is_some_and(|o| f.compute.free.saturating_add(110) >= o.required_throughput);
    if margin && f.training.is_none() && !tuning.aggressive && standard {
        // If every connected site has hit its cap, waiting for a building cannot close the gap.
        let family = if f.compute.capacity <= f.compute.energy {
            "datacenter"
        } else {
            "energy_producer"
        };
        if !f
            .bodies
            .iter()
            .filter(|b| b.connected == Some(true))
            .flat_map(|b| b.infrastructure.iter().flatten())
            .any(|i| i.kind == family && (i.level < i.max_level || i.project.is_some()))
            && let Some(order) = start(Inference)
        {
            return Some(order);
        }
        return None;
    }
    if tuning.aggressive
        && let Some(order) = start(Military).or_else(|| {
            (!margin || f.training.is_some())
                .then(|| deploy(BattleCoordinator))
                .flatten()
        })
    {
        return Some(order);
    }
    if standard {
        if f.r#match.mode == crate::frame::MatchMode::Full
            && tuning.allocation.prioritizes_training()
        {
            let threat = f
                .training
                .as_ref()
                .and_then(|run| run.site)
                .is_some_and(|site| {
                    f.events
                        .iter()
                        .any(|e| e.kind == "ascension_interrupted" && e.body == Some(site))
                        || f.transits
                            .iter()
                            .any(|t| t.owner == crate::frame::Owner::Rival && t.destination == site)
                });
            if threat && let Some(order) = deploy(BattleCoordinator) {
                return Some(order);
            }
            if !research.projects.is_empty()
                && f.training.as_ref().is_some_and(|r| r.target_tier >= 4)
                && let Some(order) = deploy(ResearchDirector)
            {
                return Some(order);
            }
        }
        if let Some(order) = deploy(EconomicOptimizer) {
            return Some(order);
        }
        if f.r#match.mode == crate::frame::MatchMode::Full
            && let Some(order) = deploy(MaintenanceOverseer)
        {
            return Some(order);
        }
        if f.income.common < 24
            && let Some(order) = start(Economy)
        {
            return Some(order);
        }
        if let Some(order) = start(Training).or_else(|| start(Economy)) {
            return Some(order);
        }
        if let Some(order) = start(Inference) {
            return Some(order);
        }
        if f.training.as_ref().is_some_and(|r| r.target_tier >= 4) {
            for t in [Defense, Military, Economy] {
                if let Some(order) = start(t) {
                    return Some(order);
                }
            }
        }
    } else {
        if let Some(order) = deploy(ScoutDirector).or_else(|| start(Defense)) {
            return Some(order);
        }
        if f.model.tier >= 3
            && f.r#match.mode == crate::frame::MatchMode::Full
            && (f.training.is_some() || !margin)
            && let Some(order) = deploy(MaintenanceOverseer)
        {
            return Some(order);
        }
        if f.tick >= 1350
            && (f.training.as_ref().is_some_and(|r| r.stalled)
                || f.training_option.as_ref().is_some_and(|o| {
                    f.compute.throughput.saturating_sub(f.compute.upkeep) < o.required_throughput
                }))
            && let Some(order) = start(Inference)
        {
            return Some(order);
        }
    }
    None
}

fn conflict_order(frame: &Frame, tuning: BotTuning) -> Option<Command> {
    use crate::frame::Owner;
    let home = developed_base(frame)?;
    home.garrison?;
    let rival = frame.rival.as_ref()?;
    let standard = tuning.defend_contacts;
    let fortify = |body: &Body| {
        body.infrastructure
            .as_ref()?
            .iter()
            .find(|i| i.kind == "military_works" && i.upgrade.as_ref().is_some_and(|o| o.enabled))
            .map(|_| Command::Upgrade {
                body: body.id,
                infra: InfrastructureKind::MilitaryWorks,
            })
    };
    if standard
        && let Some(site) = rival.training.as_ref().and_then(|r| r.site)
        && let Some(b) = frame.bodies.iter().find(|b| b.id == site)
    {
        if b.survey.as_ref().is_some_and(|o| o.enabled) {
            return Some(Command::Survey { target: site });
        }
        if b.raid
            .as_ref()
            .is_some_and(|o| o.enabled && o.raid_strength > b.garrison)
        {
            return Some(Command::Raid { target: site });
        }
    }
    if standard {
        for t in frame
            .transits
            .iter()
            .filter(|t| t.owner == Owner::Rival && matches!(t.kind.as_str(), "raid" | "assault"))
        {
            if let Some(target) = frame.bodies.iter().find(|b| b.id == t.destination)
                && (t.kind == "assault"
                    || target.garrison == Some(0)
                    || frame.training.as_ref().and_then(|r| r.site) == Some(target.id))
                && let Some(build) = fortify(target)
            {
                return Some(build);
            }
        }
    }
    let hub_guard = home
        .infrastructure
        .iter()
        .flatten()
        .find(|i| i.kind == "military_works")?;
    let (unfortified_reserve, second_guard_reserve, colony_reserve) = if frame.research.is_some() {
        (850, 2400, 1600)
    } else {
        (3000, 32000, 4500)
    };
    let spare_for_guard = hub_guard.level == 0 && frame.stockpiles.common >= unfortified_reserve
        || !standard
            && hub_guard.level == 1
            && frame.model.tier >= 2
            && rival.worlds > 0
            && frame.stockpiles.common >= second_guard_reserve;
    if spare_for_guard && let Some(order) = fortify(home) {
        return Some(order);
    }
    if tuning.aggressive
        && let Some(order) = conquest_order(frame)
    {
        return Some(order);
    }
    if frame.model.tier >= 2
        && frame.training.is_none()
        && let Some(order) = upgrade(
            home.infrastructure.iter().flatten().map(|i| (home, i)),
            InfrastructureKind::Datacenter,
        )
    {
        return Some(order);
    }
    if let Some(order) = raid_order(frame, rival, home.id, tuning) {
        return Some(order);
    }
    // Established Standard networks protect valuable surveyed approaches and their hub.
    if standard && frame.model.tier >= 2 && frame.stockpiles.common >= colony_reserve {
        if hub_guard.level < 2
            && let Some(order) = fortify(home)
        {
            return Some(order);
        }
        if let Some(order) = frame
            .bodies
            .iter()
            .filter(|b| {
                b.garrison == Some(0)
                    && b.output
                        .as_ref()
                        .is_some_and(|o| o.energy >= 40 || o.capacity >= 40)
            })
            .find_map(fortify)
        {
            return Some(order);
        }
    }
    None
}

fn conquest_order(frame: &Frame) -> Option<Command> {
    let (income_goal, minimum_gain) = if frame.research.is_some() {
        (22, 3)
    } else {
        (200, 8)
    };
    if (frame.training.is_some() || frame.model.tier >= 2) && frame.income.common < income_goal {
        let mine = frame
            .bodies
            .iter()
            .filter(|b| b.connected == Some(true))
            .flat_map(|b| b.infrastructure.iter().flatten().map(move |i| (b, i)))
            .filter(|(_, i)| {
                i.kind == "mining_site" && i.upgrade.as_ref().is_some_and(|o| o.enabled)
            })
            .filter_map(|(b, i)| {
                let e = i.effect.as_ref()?;
                (e.stat == "common").then_some((
                    e.next.saturating_sub(e.current),
                    Reverse(i.level),
                    Reverse(b.id),
                ))
            })
            .max();
        if let Some((gain, _, Reverse(body))) = mine
            && gain >= minimum_gain
        {
            return Some(Command::Upgrade {
                body,
                infra: InfrastructureKind::MiningSite,
            });
        }
    }
    if frame.model.tier >= 2 {
        if let Some((target, _)) = frame
            .bodies
            .iter()
            .filter_map(|b| Some((b, b.assault.as_ref()?)))
            .filter(|(_, a)| a.expedition.enabled && a.strength > a.defence)
            .min_by_key(|(b, a)| (Reverse(development(b)), a.expedition.ticks, b.id))
        {
            return Some(Command::Assault { target: target.id });
        }
        if let Some(order) = upgrade(
            frame
                .bodies
                .iter()
                .flat_map(|b| b.infrastructure.iter().flatten().map(move |i| (b, i))),
            InfrastructureKind::MilitaryWorks,
        ) {
            return Some(order);
        }
    }
    None
}

fn raid_order(
    frame: &Frame,
    rival: &crate::frame::Rival,
    home: u32,
    tuning: BotTuning,
) -> Option<Command> {
    use crate::frame::Owner;
    let cadence = u64::from(tuning.reaction_ticks.get()) * 4;
    if rival.training.is_some()
        && rival.worlds >= 2
        && frame.tick.is_multiple_of(cadence)
        && !frame
            .transits
            .iter()
            .any(|t| t.kind == "raid" && t.owner == Owner::You)
    {
        let contact = frame
            .events
            .iter()
            .rev()
            .find(|e| e.kind == "training_relay_located");
        if let Some(target) = contact.and_then(|e| e.body)
            && frame.bodies.iter().any(|b| {
                b.id == target
                    && b.owner_id == Some(rival.id)
                    && b.garrison == Some(0)
                    && b.raid.as_ref().is_some_and(|o| o.enabled)
            })
        {
            return Some(Command::Raid { target });
        }
        // Start reconnaissance on sighted colonies or a moon outside our home district.
        if let Some(b) = frame
            .bodies
            .iter()
            .filter(|b| {
                b.survey.as_ref().is_some_and(|o| o.enabled)
                    && (b.owner == Some(Owner::Rival)
                        || b.kind == "moon" && b.orbit.parent != Some(home))
            })
            .min_by_key(|b| {
                (
                    b.owner != Some(Owner::Rival),
                    b.survey.as_ref().unwrap().ticks,
                    b.id,
                )
            })
        {
            return Some(Command::Survey { target: b.id });
        }
    }
    None
}

// Choose a mine only if its quoted gain repays the build and brings the purchase forward.
fn mine_to_fund(f: &Frame, goal: &Resources) -> Option<Command> {
    let stock = [
        f.stockpiles.common,
        f.stockpiles.volatiles,
        f.stockpiles.rare,
    ];
    let income = [f.income.common, f.income.volatiles, f.income.rare];
    let need = [goal.common, goal.volatiles, goal.rare];
    let wait = |have: [u32; 3], rate: [u32; 3]| {
        (0..3)
            .map(|i| {
                let short = need[i].saturating_sub(have[i]);
                if short == 0 {
                    0
                } else if rate[i] == 0 {
                    u32::MAX
                } else {
                    short.div_ceil(rate[i])
                }
            })
            .max()
            .unwrap()
    };
    let current = wait(stock, income);
    let (_, body) = f
        .bodies
        .iter()
        .filter(|b| b.connected == Some(true))
        .filter_map(|b| {
            let i = b
                .infrastructure
                .as_ref()?
                .iter()
                .find(|i| i.kind == "mining_site")?;
            let o = i.upgrade.as_ref().filter(|o| o.enabled)?;
            let e = i.effect.as_ref()?;
            let resource = match e.stat.as_str() {
                "volatiles" => 1,
                "rare" => 2,
                "common" => 0,
                _ => return None,
            };
            let gain = e.next.saturating_sub(e.current);
            if gain == 0 {
                return None;
            }
            let costs = [o.cost.common, o.cost.volatiles, o.cost.rare];
            let after = std::array::from_fn(|i| stock[i] - costs[i] + income[i] * o.ticks);
            let mut rate = income;
            rate[resource] += gain;
            let ticks = o.ticks.saturating_add(wait(after, rate));
            (ticks < current).then_some((ticks, b.id))
        })
        .min()?;
    Some(Command::Upgrade {
        body,
        infra: InfrastructureKind::MiningSite,
    })
}

fn upgrade<'a>(
    families: impl Iterator<Item = (&'a Body, &'a Infra)>,
    family: InfrastructureKind,
) -> Option<Command> {
    let (body, _) = families
        .filter(|(b, i)| {
            b.connected == Some(true)
                && i.kind == <&str>::from(&family)
                && i.condition.as_deref() != Some("offline")
                && i.upgrade.as_ref().is_some_and(|o| o.enabled)
        })
        .min_by_key(|(b, i)| (i.level, b.id))?;
    Some(Command::Upgrade {
        body: body.id,
        infra: family,
    })
}

fn can_save(frame: &Frame, cost: &Resources, ticks: u32) -> bool {
    let afford =
        |have: u32, rate: u32, need: u32| have.saturating_add(rate.saturating_mul(ticks)) >= need;
    afford(frame.stockpiles.common, frame.income.common, cost.common)
        && afford(
            frame.stockpiles.volatiles,
            frame.income.volatiles,
            cost.volatiles,
        )
        && afford(frame.stockpiles.rare, frame.income.rare, cost.rare)
}

fn level_at(b: &Body, k: &str) -> u8 {
    b.infrastructure
        .iter()
        .flatten()
        .find(|i| i.kind == k)
        .map_or(0, |i| i.level)
}
// Rival development is estimated from the infrastructure visible in the seat's survey.
pub(crate) fn development(b: &Body) -> u32 {
    b.infrastructure.as_ref().map_or_else(
        || {
            b.orbital_slots.as_ref().map_or(0, |slots| slots.used)
                + u32::from(b.feeds_rival_compute == Some(true))
                + u32::from(b.known_rival_arsenal == Some(true))
        },
        |families| families.iter().map(|i| u32::from(i.level)).sum(),
    )
}
// Favour a flexible deposit when investing in a mine that will change focus.
fn productive_mine(f: &Frame) -> Option<&Body> {
    f.bodies
        .iter()
        .filter(|b| b.connected == Some(true) && b.mining.is_some())
        .filter_map(|b| {
            let yields = b.traits.as_ref()?.yields;
            let mut grades = [yields.common, yields.volatiles, yields.rare];
            grades.sort_unstable();
            Some((grades, Reverse(b.id), b))
        })
        .max_by_key(|(grades, id, _)| (*grades, *id))
        .map(|(_, _, b)| b)
}
fn developed_base(f: &Frame) -> Option<&Body> {
    f.bodies
        .iter()
        .filter(|b| b.intel == "owned")
        .max_by_key(|b| (b.is_home, development(b), Reverse(b.id)))
}

fn reserve_base<'a>(f: &'a Frame, home: &Body) -> Option<&'a Body> {
    f.bodies
        .iter()
        .filter(|b| b.intel == "owned" && b.id != home.id && b.connected == Some(true))
        .filter(|b| {
            level_at(b, "shipyard_ring") > 0
                || b.orbital_slots
                    .as_ref()
                    .is_some_and(|s| s.used < u32::from(s.total))
        })
        .filter(|b| {
            b.infrastructure
                .iter()
                .flatten()
                .any(|i| i.kind == "military_works" && i.max_level > 0)
        })
        .max_by_key(|b| {
            (
                u32::from(level_at(b, "shipyard_ring") > 0)
                    + u32::from(level_at(b, "military_works") > 0),
                b.forces.map_or(0, |g| g.ships + g.troops),
                b.orbit.parent == Some(home.id),
                b.kind == "barren_world",
                Reverse(b.id),
            )
        })
}

pub(crate) const BASE_LATTICE_LEVEL: u8 = 2;
pub(crate) const EASY_MUSTER_TICK: u64 = 950;
pub(crate) const EASY_FORCE: (u32, u32) = (1, 1);
pub(crate) const AGGRESSOR_FORCE: (u32, u32) = (4, 6);
pub(crate) const AGGRESSOR_LIMIT: (u32, u32) = (12, 14);

fn military_order(f: &Frame, t: BotTuning) -> Option<Command> {
    use crate::{
        frame::Owner,
        war::{ResultStage, UnitKind::*},
    };
    use InfrastructureKind::*;
    let owned = || f.bodies.iter().filter(|b| b.intel == "owned");
    let build = |b: &Body, k: InfrastructureKind| {
        b.infrastructure
            .as_ref()?
            .iter()
            .find(|i| i.kind == <&str>::from(&k) && i.upgrade.as_ref().is_some_and(|o| o.enabled))
            .map(|_| Command::Upgrade {
                body: b.id,
                infra: k,
            })
    };
    let home = developed_base(f)?;
    let level = level_at;
    let at_war = f
        .events
        .iter()
        .rev()
        .any(|e| matches!(e.kind.as_str(), "orbit_won" | "orbit_lost"));
    let threat = f
        .transits
        .iter()
        .any(|v| v.owner == Owner::Rival && v.kind == "fleet")
        || f.bodies
            .iter()
            .any(|b| b.owner == Some(Owner::Rival) && b.forces.is_some_and(|g| g.ships > 0));
    if t.defend_contacts
        && f.model.tier >= 2
        && (at_war
            || threat
            || f.rival.as_ref().is_some_and(|r| {
                level(home, "defense_lattice") > 0
                    && r.personality == Some(crate::config::Personality::Aggressor)
            }))
    {
        let reserve = reserve_base(f, home);
        if let Some(b) = reserve {
            for u in [Warship, GroundForce] {
                let factory = u.factory();
                if level(b, <&str>::from(&factory)) == 0
                    && let Some(c) = build(b, factory)
                {
                    return Some(c);
                }
                if b.units
                    .iter()
                    .flatten()
                    .any(|o| o.unit == u && o.enabled && o.queued == 0)
                    && b.forces.unwrap_or_default().count(u)
                        < if home.contest.is_some() || at_war {
                            4
                        } else {
                            2
                        }
                {
                    return Some(Command::BuildUnit {
                        body: b.id,
                        unit: u,
                        count: 1,
                    });
                }
            }
        }
    }
    if t.defend_contacts {
        for v in f
            .transits
            .iter()
            .filter(|v| v.owner == Owner::Rival && matches!(v.kind.as_str(), "fleet" | "raid"))
        {
            if let Some(b) = owned().find(|b| b.id == v.destination)
                && level(b, "defense_lattice") < v.forces.map_or(1, |g| g.ships.max(1)) as u8
                && let Some(c) = build(b, DefenseLattice)
            {
                return Some(c);
            }
        }
        if let Some(b) = f
            .transits
            .iter()
            .filter(|v| v.owner == Owner::Rival && v.forces.is_some_and(|g| g.troops > 0))
            .find_map(|v| {
                owned().find(|b| {
                    b.id == v.destination
                        && level(b, "military_works") < v.forces.unwrap().troops as u8
                        && build(b, MilitaryWorks).is_some()
                })
            })
        {
            return build(b, MilitaryWorks);
        }
        if let Some(run) = f.rival.as_ref().and_then(|r| r.training.as_ref())
            && f.tick.is_multiple_of(u64::from(t.reaction_ticks.get()) * 3)
            && run.target_tier == f.r#match.winning_tier
            && let Some(b) = f
                .bodies
                .iter()
                .filter(|b| {
                    b.owner_id == f.rival.as_ref().map(|r| r.id)
                        && b.raid.as_ref().is_some_and(|o| {
                            o.enabled && o.strength.zip(o.defence).is_some_and(|(a, d)| a > d)
                        })
                        && b.relay.as_ref().is_some_and(|r| r.status == "online")
                })
                .min_by_key(|b| {
                    (
                        Some(b.id) != run.site,
                        Reverse(development(b)),
                        b.raid.as_ref().unwrap().ticks,
                    )
                })
        {
            return Some(Command::Raid { target: b.id });
        }
    }
    if f.model.tier < 2 {
        return None;
    }
    let aggressive = t.aggressive;
    // A fortified production world buys time for civilian construction. Keep issuing military
    // orders between investments, with incoming attacks and relief handled first.
    if !aggressive
        && t.defend_contacts
        && at_war
        && home.contest.is_none()
        && level(home, "defense_lattice") >= 2
        && !f.tick.is_multiple_of(3 * u64::from(t.reaction_ticks.get()))
    {
        return None;
    }
    if !aggressive && t.defend_contacts && (threat || at_war) {
        if let Some(order) = research_order(f, t, crate::mind::Track::Military) {
            return Some(order);
        }
        if let Some(agent) = f
            .agents
            .iter()
            .find(|a| a.kind == crate::mind::AgentKind::BattleCoordinator && a.deploy.enabled)
            && f.training_option.as_ref().is_none_or(|o| {
                f.compute.free + f.compute.agents < o.required_throughput
                    || f.compute.free >= o.required_throughput.saturating_add(agent.throughput)
            })
        {
            return Some(Command::DeployAgent { agent: agent.kind });
        }
    }
    let exposed_empire = t.defend_contacts
        && !aggressive
        && f.rival
            .as_ref()
            .is_some_and(|r| r.model.tier == 1 && r.training.is_none() && r.worlds >= 2);
    if (aggressive
        || exposed_empire
        || t.defend_contacts && f.rival.as_ref().is_some_and(|r| r.model.tier >= 2))
        && let Some(b) = f
            .bodies
            .iter()
            .filter(|b| {
                (b.owner == Some(Owner::Rival)
                    || b.kind == "habitable_planet"
                    || (at_war || exposed_empire)
                        && b.orbit.parent.is_some_and(|id| {
                            f.bodies
                                .iter()
                                .any(|world| world.id == id && world.owner == Some(Owner::Rival))
                        }))
                    && b.intel == "obscured"
                    && b.survey.as_ref().is_some_and(|o| o.enabled)
            })
            .min_by_key(|b| {
                (
                    b.owner != Some(Owner::Rival),
                    b.survey.as_ref().unwrap().ticks,
                    b.id,
                )
            })
    {
        return Some(Command::Survey { target: b.id });
    }
    if !aggressive
        && t.defend_contacts
        && f.rival.as_ref().is_some_and(|r| r.model.tier >= 2)
        && level(home, "military_works") == 0
        && let Some(c) = build(home, MilitaryWorks)
    {
        return Some(c);
    }
    if level(home, "defense_lattice")
        < if t.defend_contacts && !aggressive && threat {
            3
        } else {
            BASE_LATTICE_LEVEL
        }
        && (!aggressive || threat)
        && let Some(c) = build(home, DefenseLattice)
    {
        return Some(c);
    }
    if t.defend_contacts
        && (aggressive || !threat || at_war)
        && !f
            .transits
            .iter()
            .any(|v| v.owner == Owner::You && v.kind == "fleet")
    {
        let target = f
            .bodies
            .iter()
            .filter(|b| {
                b.contest
                    .as_ref()
                    .is_none_or(|s| s.attacker == Owner::You && s.stage == "blockade")
            })
            .filter_map(|b| {
                let a = b.assault.as_ref()?;
                let plan = a.forecast.as_ref()?;
                let counterattack = at_war
                    && plan.surface.as_ref().is_some_and(|s| {
                        s.attack >= s.defence.saturating_add(12)
                            && a.strength >= a.defence.saturating_add(15)
                    })
                    && home.contest.is_none();
                let invades = plan.result == ResultStage::Occupation
                    && (aggressive || counterattack || !threat);
                let blockade = aggressive
                    && f.rival.as_ref()?.training.is_some()
                    && plan.result == ResultStage::Blockade;
                (a.expedition.enabled && (invades || blockade)).then_some((b, a))
            })
            .min_by_key(|(b, a)| {
                let attacking = f.players.len() > 2
                    && f.transits.iter().any(|t| {
                        Some(t.owner_id) == b.owner_id
                            && t.kind == "fleet"
                            && f.bodies
                                .iter()
                                .any(|x| x.id == t.destination && x.owner == Some(Owner::You))
                    });
                (
                    !attacking,
                    Reverse(development(b)),
                    a.expedition.ticks,
                    b.id,
                )
            });
        if let Some((b, a)) = target {
            if a.forecast.as_ref().is_some_and(|p| p.stale)
                && !f.events.iter().rev().any(|e| {
                    e.body == Some(b.id) && e.kind == "survey_arrived" && f.tick - e.tick < 150
                })
            {
                if b.survey.as_ref().is_some_and(|o| o.enabled) {
                    return Some(Command::Survey { target: b.id });
                }
            } else {
                if !aggressive
                    && let Some(g) = a.forces
                    && let Some(plan) = &a.forecast
                    && let Some(s) = &plan.surface
                    && plan.result == ResultStage::Occupation
                {
                    let ships = (a.defence / (a.strength / g.ships.max(1)).max(1)
                        + 1
                        + u32::from(plan.stale))
                    .min(g.ships);
                    let troops = (s.defence / (s.attack / g.troops.max(1)).max(1)
                        + 1
                        + u32::from(plan.stale))
                    .min(g.troops);
                    return Some(Command::SendFleet {
                        origin: a.expedition.origin,
                        target: b.id,
                        ships,
                        troops,
                    });
                }
                return Some(Command::Assault { target: b.id });
            }
        }
    }
    if aggressive
        && f.bodies.iter().any(|b| {
            b.contest
                .as_ref()
                .is_some_and(|s| s.attacker == Owner::You && s.stage == "blockade")
        })
        && home.forces.is_some_and(|g| g.ships == 0)
        && let Some(o) = home
            .units
            .iter()
            .flatten()
            .find(|u| u.unit == Warship && u.queued == 0)
    {
        if o.enabled {
            return Some(Command::BuildUnit {
                body: home.id,
                unit: Warship,
                count: 1,
            });
        }
        if o.supported.used >= o.supported.total
            && let Some(c) = build(home, ShipyardRing)
        {
            return Some(c);
        }
    }
    let raising = aggressive
        || exposed_empire
        || t.defend_contacts && (threat || at_war)
        || if t.defend_contacts {
            f.training.is_some() || f.stockpiles.common > 1850
        } else {
            f.tick >= EASY_MUSTER_TICK
        };
    if raising {
        let limit = if aggressive {
            AGGRESSOR_FORCE
        } else if t.defend_contacts {
            if at_war { (4, 6) } else { (2, 3) }
        } else {
            EASY_FORCE
        };
        for (unit, count) in [(Warship, limit.0), (GroundForce, limit.1)] {
            let k = unit.factory();
            if level(home, <&str>::from(&k)) == 0
                && let Some(order) = build(home, k)
            {
                return Some(order);
            }
            if let Some(o) = home.units.iter().flatten().find(|o| o.unit == unit)
                && o.enabled
                && o.supported.used < count
            {
                return Some(Command::BuildUnit {
                    body: home.id,
                    unit,
                    count: 1,
                });
            }
        }
        if threat
            && level(home, "military_works") < if t.defend_contacts { 2 } else { 1 }
            && let Some(c) = build(home, MilitaryWorks)
        {
            return Some(c);
        }
    }
    if t.defend_contacts
        && (at_war || threat)
        && let Some(moon) = owned().find(|b| b.orbit.parent == Some(home.id))
        && let Some(g) = home.forces
        && g.ships >= 3
        && g.troops >= 3
        && moon.forces.is_some_and(|g| g.ships == 0)
        && !f
            .transits
            .iter()
            .any(|v| v.owner == Owner::You && v.destination == moon.id && v.kind == "fleet")
    {
        return Some(Command::SendFleet {
            origin: home.id,
            target: moon.id,
            ships: 2,
            troops: 2,
        });
    }
    if aggressive
        && f.bodies.iter().any(|b| {
            b.owner == Some(Owner::Rival)
                && b.assault.as_ref().is_some_and(|a| {
                    a.forecast
                        .as_ref()
                        .is_some_and(|p| p.result != ResultStage::Occupation)
                })
        })
    {
        for o in home.units.iter().flatten() {
            if o.supported.used >= o.supported.total
                && o.supported.total
                    < if o.unit == Warship {
                        AGGRESSOR_LIMIT.0
                    } else {
                        AGGRESSOR_LIMIT.1
                    }
                && let Some(c) = build(home, o.unit.factory())
            {
                return Some(c);
            }
            if o.enabled
                && o.queued == 0
                && o.supported.used
                    < if o.unit == Warship {
                        AGGRESSOR_LIMIT.0
                    } else {
                        AGGRESSOR_LIMIT.1
                    }
            {
                return Some(Command::BuildUnit {
                    body: home.id,
                    unit: o.unit,
                    count: 1,
                });
            }
        }
    }
    if !aggressive
        && t.defend_contacts
        && f.model.tier >= 3
        && let Some(site) = owned()
            .filter(|b| {
                b.infrastructure
                    .iter()
                    .flatten()
                    .any(|i| i.kind == "ascension_complex" && (i.level > 0 || i.project.is_some()))
            })
            .find(|b| level(b, "defense_lattice") < 3 && build(b, DefenseLattice).is_some())
    {
        return build(site, DefenseLattice);
    }
    if !aggressive
        && t.defend_contacts
        && (threat
            || at_war
            || f.training
                .as_ref()
                .is_some_and(|r| r.target_tier == f.r#match.winning_tier))
        && let Some(b) = owned()
            .filter(|b| level(b, "defense_lattice") == 0 && build(b, DefenseLattice).is_some())
            .max_by_key(|b| b.output.as_ref().map_or(0, |o| o.capacity + o.energy))
    {
        return build(b, DefenseLattice);
    }
    None
}

fn emergency_order(f: &Frame, t: BotTuning) -> Option<Command> {
    use crate::{escalation::StrikeYield, frame::Owner, mind::Track::Military};
    let owned = || f.bodies.iter().filter(|b| b.owner == Some(Owner::You));
    let build = |b: &Body, k: InfrastructureKind| {
        let i = b
            .infrastructure
            .as_ref()?
            .iter()
            .find(|i| i.kind == <&str>::from(&k))?;
        i.upgrade.as_ref()?.enabled.then_some(Command::Upgrade {
            body: b.id,
            infra: k,
        })
    };
    let salvos = || f.transits.iter().filter(|v| v.kind == "strike");
    for t in salvos().filter(|v| v.owner == Owner::Rival) {
        let Some(b) = owned().find(|b| b.id == t.destination) else {
            continue;
        };
        if b.interception.unwrap_or(0) < t.strike?.warheads
            && let Some(c) = build(b, InfrastructureKind::MilitaryWorks)
                .or_else(|| build(b, InfrastructureKind::DefenseLattice))
        {
            return Some(c);
        }
        if b.interception.unwrap_or(0) < t.strike?.warheads
            && !f
                .transits
                .iter()
                .any(|v| v.owner == Owner::You && v.destination == b.id && v.kind == "fleet")
            && let Some(base) = owned()
                .filter(|base| base.id != b.id && base.forces.is_some_and(|g| g.ships >= 2))
                .max_by_key(|base| base.forces.unwrap().ships)
        {
            return Some(Command::SendFleet {
                origin: base.id,
                target: b.id,
                ships: base
                    .forces
                    .unwrap()
                    .ships
                    .min(2 * (t.strike?.warheads - b.interception.unwrap_or(0))),
                troops: 0,
            });
        }
    }
    if !t.defend_contacts || f.r#match.mode != crate::frame::MatchMode::Full {
        return None;
    }
    let site = f.rival.as_ref()?.training.as_ref().and_then(|r| r.site);
    let tech = f
        .research
        .as_ref()?
        .tracks
        .iter()
        .find(|tr| tr.kind == Military)?;
    if f.bodies.iter().any(|b| b.known_rival_arsenal == Some(true)) {
        for b in owned().filter(|b| {
            developed_base(f).is_some_and(|base| base.id == b.id)
                || f.training.as_ref().and_then(|r| r.site) == Some(b.id)
        }) {
            if b.interception.unwrap_or(0) < 4
                && let Some(c) = build(b, InfrastructureKind::MilitaryWorks)
                    .or_else(|| build(b, InfrastructureKind::DefenseLattice))
            {
                return Some(c);
            }
        }
    }
    if f.model.tier < 3 || salvos().any(|s| s.owner == Owner::You) {
        return None;
    }
    let target = f
        .bodies
        .iter()
        .filter(|b| {
            b.owner == Some(Owner::Rival)
                && (site == Some(b.id)
                    || t.aggressive
                        && (b.feeds_rival_compute == Some(true)
                            && (b.interception.unwrap_or(0) > 0 || b.garrison.unwrap_or(0) >= 20)))
        })
        .filter(|b| {
            // A favourable landing forecast does not guarantee the occupation can survive relief.
            let failed_hold = t.aggressive
                && f.events.iter().rev().any(|event| {
                    event.body == Some(b.id)
                        && event.actor == Some(Owner::Rival)
                        && event.kind == "occupation_broken"
                });
            let fortified = b.garrison.unwrap_or(0) >= 30 || b.interception.unwrap_or(0) >= 2;
            failed_hold
                || t.aggressive && fortified && b.feeds_rival_compute == Some(true)
                || b.assault.as_ref().is_none_or(|a| {
                    !a.expedition.enabled
                        || a.forecast
                            .as_ref()
                            .is_none_or(|p| p.result != crate::war::ResultStage::Occupation)
                        || site == Some(b.id)
                            && f.rival
                                .as_ref()
                                .and_then(|r| r.training.as_ref())
                                .is_some_and(|r| {
                                    r.required_ticks.zip(r.progress_ticks).is_some_and(
                                        |(end, now)| {
                                            a.expedition.ticks
                                                + a.forecast
                                                    .as_ref()
                                                    .and_then(|p| p.hold_ticks)
                                                    .unwrap_or(0)
                                                >= end - now
                                        },
                                    )
                                })
                })
        })
        .min_by_key(|b| {
            (
                Some(b.id) != site,
                b.strike.as_ref().is_none_or(|s| !s.cripple.enabled),
                b.interception.unwrap_or(0),
                Reverse(development(b)),
                b.id,
            )
        });
    if let Some(b) = target
        && let Some(s) = &b.strike
    {
        let (y, o) = if t.aggressive && site != Some(b.id) && s.destroy.enabled {
            (StrikeYield::Destroy, &s.destroy)
        } else {
            (StrikeYield::Cripple, &s.cripple)
        };
        // Allow for another defensive project during flight. A public countdown can force an earlier shot.
        let time_left = f
            .rival
            .as_ref()?
            .training
            .as_ref()
            .filter(|r| r.site == Some(b.id) && r.stalled != Some(true))
            .and_then(|r| r.required_ticks.zip(r.progress_ticks))
            .map(|(end, now)| end.saturating_sub(now));
        let urgent = time_left.is_some_and(|left| left <= o.ticks + 90);
        let target_size = o.warheads_needed.saturating_add(3).clamp(4, 8);
        let packed = owned()
            .find(|base| base.id == o.origin)
            .and_then(|base| base.arsenal.as_ref())
            .is_some_and(|a| {
                a.warheads == a.capacity && a.warheads >= o.warheads_needed.saturating_add(1)
            });
        if o.enabled
            && time_left.is_none_or(|left| left >= o.ticks)
            && (o.warheads_available >= target_size || packed || urgent)
            && f.training.as_ref().is_none_or(|r| {
                r.target_tier != f.r#match.winning_tier
                    || r.stalled
                    || r.required_ticks - r.progress_ticks > o.ticks
            })
        {
            return Some(Command::LaunchStrike {
                origin: o.origin,
                target: b.id,
                r#yield: y,
                warheads: o.warheads_available,
            });
        }
    }
    if let Some(b) = target
        && b.intel != "surveyed"
        && b.survey.as_ref().is_some_and(|o| o.enabled)
    {
        return Some(Command::Survey { target: b.id });
    }
    // Finish the first battlefield salvo before opening a second research project.
    // Serial production otherwise leaves half a magazine when the campaign is decided.
    if t.aggressive
        && target.is_some()
        && site.is_none()
        && !f.events.iter().any(|e| e.kind == "strike_launched")
        && let Some(base) = owned().find(|b| {
            b.arsenal
                .as_ref()
                .is_some_and(|a| a.warheads > 0 && a.warheads < 4 && a.build.enabled)
        })
    {
        return Some(Command::BuildWarhead { body: base.id });
    }
    // A late reserve can answer an announcement. Prioritize the sovereign run while the opponent is behind.
    if !t.aggressive
        && site.is_none()
        && f.rival.as_ref()?.model.tier < 4
        && f.rival
            .as_ref()?
            .training
            .as_ref()
            .is_none_or(|r| r.target_tier < 4)
    {
        return None;
    }
    if site.is_none()
        && f.training.is_none()
        && let Some(o) = &f.training_option
        && (f
            .stockpiles
            .rare
            .saturating_add(f.income.rare.saturating_mul(30))
            < o.cost.rare + 440
            || f.stockpiles
                .volatiles
                .saturating_add(f.income.volatiles.saturating_mul(30))
                < o.cost.volatiles + 235)
    {
        return None;
    }
    if site.is_none() && f.income.rare < 7 && f.stockpiles.rare < 900 {
        return None;
    }
    if tech.level < 3 {
        return research_order(f, t, tech.kind);
    }
    let arsenal = owned().find(|b| b.arsenal.is_some());
    let Some(b) = arsenal else {
        return owned().find_map(|b| build(b, InfrastructureKind::StrategicArsenal));
    };
    let a = b.arsenal.as_ref()?;
    if a.warheads >= 2
        && t.aggressive
        && tech.level == 3
        && let Some(order) = research_order(f, t, tech.kind)
    {
        return Some(order);
    }
    if a.build.enabled {
        return Some(Command::BuildWarhead { body: b.id });
    }
    if target
        .and_then(|v| v.strike.as_ref())
        .is_some_and(|s| s.cripple.warheads_needed.saturating_add(3) > a.capacity)
    {
        return build(b, InfrastructureKind::StrategicArsenal);
    }
    None
}
