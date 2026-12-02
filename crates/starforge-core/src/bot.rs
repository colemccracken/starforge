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
    let families = || {
        frame.bodies.iter().flat_map(|body| {
            body.infrastructure
                .iter()
                .flatten()
                .map(move |infra| (body, infra))
        })
    };

    if let Some((body, infra)) = families().find(|(_, i)| {
        i.condition.as_deref() == Some("offline") && i.repair.as_ref().is_some_and(|o| o.enabled)
    }) {
        let kind = infrastructure_family_kinds()
            .iter()
            .find(|k| <&str>::from(*k) == infra.kind)?;
        return Some(Command::Repair {
            body: body.id,
            infra: kind.clone(),
        });
    }
    if let Some(order) = conflict_order(frame, tuning) {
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
        .or_else(|| frame.training.as_ref().map(|r| r.required_throughput));
    let owns = |kind: &str| {
        frame
            .bodies
            .iter()
            .any(|b| b.intel == "owned" && b.kind == kind)
    };
    let needs_gas = !owns("gas_giant");
    let needs_rare = !owns("asteroid_cluster");
    let mut saving = false;
    if requirement.is_some_and(|needed| {
        frame
            .compute
            .throughput
            .saturating_sub(frame.compute.upkeep)
            < needed
    }) {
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
        if let Some(order) = upgrade(families(), family.clone()) {
            return Some(order);
        }
        saving = tuning.save_ticks > 0
            && families().any(|(_, i)| {
                i.kind == <&str>::from(&family)
                    && i.project.is_none()
                    && i.upgrade
                        .as_ref()
                        .is_some_and(|o| can_save(frame, &o.cost, tuning.save_ticks))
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
    if saving {
        return None;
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
            if let Some(order) = upgrade(families(), InfrastructureKind::GroundDefenseSite) {
                return Some(order);
            }
        }
    }
    upgrade(families(), InfrastructureKind::MiningSite).or_else(|| {
        frame.training.as_ref()?;
        upgrade(
            families().filter(|(b, _)| {
                b.garrison.is_some()
                    && !b.is_home
                    && b.output.as_ref().is_some_and(|o| o.capacity + o.energy > 0)
            }),
            InfrastructureKind::RelayUplink,
        )
    })
}

fn conflict_order(frame: &Frame, tuning: BotTuning) -> Option<Command> {
    use crate::frame::Owner;
    let home = frame.bodies.iter().find(|b| b.is_home)?;
    home.garrison?;
    let rival = frame.rival.as_ref()?;
    let standard = tuning.defend_contacts;
    let fortify = |body: &Body| {
        body.infrastructure
            .as_ref()?
            .iter()
            .find(|i| {
                i.kind == "ground_defense_site" && i.upgrade.as_ref().is_some_and(|o| o.enabled)
            })
            .map(|_| Command::Upgrade {
                body: body.id,
                infra: InfrastructureKind::GroundDefenseSite,
            })
    };
    if standard {
        for t in frame
            .transits
            .iter()
            .filter(|t| t.owner == Owner::Rival && matches!(t.kind.as_str(), "raid" | "assault"))
        {
            if let Some(target) = frame.bodies.iter().find(|b| b.id == t.destination)
                && (t.kind == "assault" || target.garrison == Some(0))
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
        .find(|i| i.kind == "ground_defense_site")?;
    let spare_for_guard = hub_guard.level == 0 && frame.stockpiles.common >= 3000
        || !standard
            && hub_guard.level == 1
            && frame.model.tier >= 2
            && rival.home.is_some()
            && frame.stockpiles.common >= 32_000;
    if spare_for_guard && let Some(order) = fortify(home) {
        return Some(order);
    }
    if tuning.aggressive
        && let Some(order) = conquest_order(frame, rival)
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
    if standard && frame.model.tier >= 2 && frame.stockpiles.common >= 4500 {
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

fn conquest_order(frame: &Frame, rival: &crate::frame::Rival) -> Option<Command> {
    use crate::frame::Owner;
    if (frame.training.is_some() || frame.model.tier >= 2) && frame.income.common < 200 {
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
            && gain >= 8
        {
            return Some(Command::Upgrade {
                body,
                infra: InfrastructureKind::MiningSite,
            });
        }
    }
    if frame.model.tier >= 2 {
        let owns_role = |kind: &str| {
            frame
                .bodies
                .iter()
                .any(|b| b.owner == Some(Owner::You) && b.kind == kind)
        };
        let strategic_colony = |b: &Body| {
            (matches!(b.kind.as_str(), "gas_giant" | "asteroid_cluster") && !owns_role(&b.kind))
                || b.site.as_ref().is_some_and(|s| s.kind == "dormant_array")
                || (b.garrison == Some(0)
                    && b.traits
                        .as_ref()
                        .is_some_and(|t| t.richness == "high" || t.energy_potential == "high"))
        };
        // Scout hub candidates before committing to a long chain of colony battles.
        if let Some(b) = frame
            .bodies
            .iter()
            .filter(|b| {
                b.kind == "habitable_planet" && b.survey.as_ref().is_some_and(|o| o.enabled)
            })
            .min_by_key(|b| {
                (
                    Some(b.id) != rival.home,
                    b.survey.as_ref().unwrap().ticks,
                    b.id,
                )
            })
        {
            return Some(Command::Survey { target: b.id });
        }
        if let Some(target) = frame
            .bodies
            .iter()
            .filter(|b| {
                (Some(b.id) == rival.home
                    || (strategic_colony(b)
                        && frame.tick.is_multiple_of(120)
                        && !frame
                            .transits
                            .iter()
                            .any(|t| t.kind == "assault" && t.owner == Owner::You)))
                    && b.assault
                        .as_ref()
                        .is_some_and(|a| a.expedition.enabled && a.strength > a.defence)
            })
            .min_by_key(|b| {
                (
                    Some(b.id) != rival.home,
                    b.assault.as_ref().unwrap().expedition.ticks,
                    b.id,
                )
            })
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
            .find(|e| e.kind == "rival_sighted" && e.infra.as_deref() == Some("relay_uplink"));
        if let Some(target) = contact.and_then(|e| e.body)
            && frame.bodies.iter().any(|b| {
                b.id == target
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
                    && (b.owner == Some(Owner::Rival) && Some(b.id) != rival.home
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
